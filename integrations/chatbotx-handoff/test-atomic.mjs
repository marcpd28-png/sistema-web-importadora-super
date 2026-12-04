import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import pg from 'pg';
import vm from 'node:vm';
import {guardedAutomationSend} from './automation-send-guard.mjs';
const schema='superbot_test_'+Date.now();
const base=new pg.Pool({connectionString:process.env.CHATBOTX_TEST_DATABASE_URL,max:1});
const pool=new pg.Pool({connectionString:process.env.CHATBOTX_TEST_DATABASE_URL,max:5,options:`-c search_path=${schema}`});
const results=[];
const data=(revision=0)=>({conversation:{id:'123',workspaceId:'10'},message:{senderType:'api',clientId:`95041204${String(revision).padStart(12,'0')}00000000000000000001`}});
const reset=async()=>{await pool.query('TRUNCATE "Message","Conversation"');await pool.query('INSERT INTO "Conversation"(id,"workspaceId","botEnabled") VALUES(123,10,true)');};
async function check(name,fn){await reset();await fn();results.push({name,pass:true});console.log('PASS',name);}
try {
 await base.query(`CREATE SCHEMA ${schema}`);
 await pool.query(`CREATE TABLE "Conversation"(id bigint PRIMARY KEY,"workspaceId" bigint,"botEnabled" boolean,"assignedUserId" bigint,"assignedInboxTeamId" bigint,"archivedAt" timestamptz,"updatedAt" timestamptz,"additionalAttributes" jsonb);
 CREATE TABLE "Message"(id bigint,"conversationId" bigint,"workspaceId" bigint,"senderType" text,"messageType" text);
 CREATE TABLE "WorkspaceMember"("workspaceId" bigint,"userId" bigint);
 CREATE TABLE "InboxTeam"(id bigint,"workspaceId" bigint);
 CREATE TABLE "InboxTeamMember"("inboxTeamId" bigint,"userId" bigint);
 INSERT INTO "WorkspaceMember" VALUES(10,101),(10,102),(10,103);
 INSERT INTO "InboxTeam" VALUES(200,10),(201,11);
 INSERT INTO "InboxTeamMember" VALUES(200,101),(200,102),(200,103);`);
 await pool.query(readFileSync(new URL('./automation-control.sql',import.meta.url),'utf8'));
 await check('enabled conversation dispatches once',async()=>{let count=0;await guardedAutomationSend(pool,data(),async()=>{count++;});assert.equal(count,1);});
 await check('pause committed before send rejects queued response',async()=>{await pool.query('UPDATE "Conversation" SET "botEnabled"=false');let count=0;await assert.rejects(guardedAutomationSend(pool,data(),async()=>{count++;}),/PAUSED_OR_STALE/);assert.equal(count,0);});
 await check('pause transaction wins race with send',async()=>{const c=await pool.connect();try{await c.query('BEGIN');await c.query('UPDATE "Conversation" SET "botEnabled"=false');let count=0;const send=guardedAutomationSend(pool,data(),async()=>{count++;});const rejected=assert.rejects(send,/PAUSED_OR_STALE/);await c.query('COMMIT');await rejected;assert.equal(count,0);}finally{c.release();}});
 await check('send transaction wins; pause waits until provider settles',async()=>{let entered,release;const inside=new Promise(r=>entered=r),gate=new Promise(r=>release=r);let count=0,paused=false;const send=guardedAutomationSend(pool,data(),async()=>{count++;entered();await gate;});await inside;const pause=pool.query('UPDATE "Conversation" SET "botEnabled"=false').then(()=>{paused=true;});await new Promise(r=>setTimeout(r,30));assert.equal(paused,false);release();await send;await pause;assert.equal(count,1);assert.equal(paused,true);await assert.rejects(guardedAutomationSend(pool,data(),async()=>{count++;}),/PAUSED_OR_STALE/);assert.equal(count,1);});
 await check('pause then resume does not revive stale queued replies',async()=>{await pool.query('UPDATE "Conversation" SET "botEnabled"=false');await pool.query('UPDATE "Conversation" SET "botEnabled"=true');await assert.rejects(guardedAutomationSend(pool,data(),async()=>assert.fail()),/PAUSED_OR_STALE/);let count=0;await guardedAutomationSend(pool,data(2),async()=>{count++;});assert.equal(count,1);});
 await check('human message invalidates older generated answer',async()=>{await pool.query(`INSERT INTO "Message" VALUES(1,123,10,'user','outgoing')`);await assert.rejects(guardedAutomationSend(pool,data(),async()=>assert.fail()),/PAUSED_OR_STALE/);});
 await check('automation message does not invalidate its own revision',async()=>{await pool.query(`INSERT INTO "Message" VALUES(1,123,10,'api','outgoing')`);await guardedAutomationSend(pool,data(),async()=>{});});
 await check('assignment blocks automatic dispatch',async()=>{await pool.query('UPDATE "Conversation" SET "assignedUserId"=101');await assert.rejects(guardedAutomationSend(pool,data(),async()=>assert.fail()),/PAUSED_OR_STALE/);});
 await check('wrong workspace never dispatches',async()=>{const d=data();d.conversation.workspaceId='11';await assert.rejects(guardedAutomationSend(pool,d,async()=>assert.fail()),/PAUSED_OR_STALE/);});
 await check('malformed token fails closed',async()=>{const d=data();d.message.clientId='95041204bad';await assert.rejects(guardedAutomationSend(pool,d,async()=>assert.fail()),/INVALID_DELIVERY_TOKEN/);});
 await check('human sends are not blocked by automation policy',async()=>{await pool.query('UPDATE "Conversation" SET "botEnabled"=false');let count=0;const d=data();d.message.senderType='user';await guardedAutomationSend(pool,d,async()=>{count++;});assert.equal(count,1);});
 await check('provider failure releases lock and permits human pause',async()=>{await assert.rejects(guardedAutomationSend(pool,data(),async()=>{throw Error('provider_failure');}),/provider_failure/);await pool.query('UPDATE "Conversation" SET "botEnabled"=false');});
 await check('lost commit acknowledgement after accepted send does not trigger duplicate retry',async()=>{
   const flaky={connect:async()=>{const c=await pool.connect();return {query:async(...args)=>{const result=await c.query(...args);if(args[0]==='COMMIT')throw Error('lost_commit_ack');return result;},release:error=>c.release(error)};}};
   let count=0;const result=await guardedAutomationSend(flaky,data(),async()=>{count++;return {sentCount:1};});
   assert.equal(result.sentCount,1);assert.equal(count,1);
 });
 await check('assignment requires paused conversation',async()=>{await assert.rejects(pool.query('SELECT super_assign_if_unassigned(10,123,$1)',['t_200']),/pause_not_confirmed/);});
 await check('team assignment verifies workspace and members',async()=>{await pool.query('UPDATE "Conversation" SET "botEnabled"=false');await pool.query('SELECT super_assign_if_unassigned(10,123,$1)',['t_200']);const {rows}=await pool.query('SELECT "assignedInboxTeamId"::text AS team FROM "Conversation"');assert.equal(rows[0].team,'200');});
 await check('cross-workspace team rejected',async()=>{await pool.query('UPDATE "Conversation" SET "botEnabled"=false');await assert.rejects(pool.query('SELECT super_assign_if_unassigned(10,123,$1)',['t_201']),/team_not_in_workspace/);});
 await check('manual assignee wins race and is not replaced',async()=>{const c=await pool.connect();try{await c.query('BEGIN');await c.query('UPDATE "Conversation" SET "botEnabled"=false,"assignedUserId"=102');const assigning=pool.query('SELECT super_assign_if_unassigned(10,123,$1) AS result',['t_200']);await c.query('COMMIT');assert.equal((await assigning).rows[0].result.preserved,true);const {rows}=await pool.query('SELECT "assignedUserId"::text AS owner FROM "Conversation"');assert.equal(rows[0].owner,'102');}finally{c.release();}});
 await check('two concurrent handoffs preserve the first owner',async()=>{await pool.query('UPDATE "Conversation" SET "botEnabled"=false');const rows=await Promise.all([pool.query('SELECT super_assign_if_unassigned(10,123,$1) AS result',['u_101']),pool.query('SELECT super_assign_if_unassigned(10,123,$1) AS result',['u_103'])]);assert.equal(rows.filter(x=>x.rows[0].result.preserved).length,1);});
 await check('unknown advisor rejected',async()=>{await pool.query('UPDATE "Conversation" SET "botEnabled"=false');await assert.rejects(pool.query('SELECT super_assign_if_unassigned(10,123,$1)',['u_999']),/assignee_not_in_workspace/);});
 await check('actual patched worker cancels stale queued job without provider call',async()=>{
   await pool.query('UPDATE "Conversation" SET "botEnabled"=false');
   const source=readFileSync(new URL('./send-message-ZbKcjMfK.mjs',import.meta.url),'utf8');
   const fn=source.slice(source.indexOf('async function sendMessageToChannel('),source.indexOf('async function deleteMessageFromChannel'));
   let providerCalls=0,cancelled=0;
   const handler=vm.runInNewContext('('+fn+')',{
     db:{$client:pool},guardedAutomationSend,isBulkOutboundMetadata:()=>false,
     resolveIntegrationContextFromContactInbox:async()=>({integration:{runChannelHandler:async()=>{providerCalls++;return {messageIds:[],sentCount:1};}},ctx:{}}),
     resolveChannelConversationId:()=> 'fake',recordMessageSendError:async()=>{cancelled++;},Date,
   });
   const job=data();job.contactInbox={channel:'messenger'};
   const result=await handler(job);
   assert.equal(result.sentCount,0);assert.equal(providerCalls,0);assert.equal(cancelled,1);
 });
} finally {
 await pool.end();
 // Exact schema generated by this test only; never drop the public schema or live tables.
 if(!/^superbot_test_\d+$/.test(schema))throw Error('invalid test schema');
 await base.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
 await base.end();
 writeFileSync(new URL('./atomic-test-results.json',import.meta.url),JSON.stringify({tests:results,passed:results.length,schemaRemoved:true},null,2));
}
