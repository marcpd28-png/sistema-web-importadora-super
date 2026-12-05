import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';

async function main() {
  const schema = `messenger_queue_test_${Date.now()}`;
  assert.match(schema,/^messenger_queue_test_\d+$/);
  const admin = new PrismaClient();
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set('schema',schema); process.env.DATABASE_URL=url.toString();
  const { prisma } = await import('../src/lib/prisma');
  try {
    await prisma.$executeRawUnsafe(`CREATE TYPE "UserRole" AS ENUM ('ADMIN','ASESOR','USERSHOP','PROMOTOR')`);
    await prisma.$executeRawUnsafe(`CREATE TABLE "User" (id TEXT PRIMARY KEY,email TEXT,name TEXT,role "UserRole","createdAt" TIMESTAMPTZ)`);
    const sql = await readFile('queue-schema.sql','utf8');
    for(const statement of sql.split(';').filter(s=>s.trim())) await prisma.$executeRawUnsafe(statement);
    await prisma.$executeRawUnsafe(`INSERT INTO "User" VALUES ('c','candy@importadora.com','Candy','ASESOR','2020-01-01'),('k','kimberlin@importadora.com','Kimberlin','ASESOR','2020-01-01'),('g','geydy@importadora.com','Geydy','ASESOR','2020-01-01')`);
    await prisma.$executeRawUnsafe(`INSERT INTO "SocialAdvisorQueueState"(channel,"startedAt") VALUES ('messenger','2026-12-04T00:00:00Z')`);
    const q = await import('../src/lib/social-advisor-queue');
    const make = (n:number,createdAt='2026-12-05T00:00:00Z') => ({id:String(n),createdAt,lastActivityAt:createdAt,botEnabled:true,contact:{fullName:`Test ${n}`},contactInboxes:[{id:'1',inboxId:'2',channel:'messenger',lastIncomingMessageAt:createdAt,inbox:{name:'Test'}}]});
    const batch = Array.from({length:10},(_,i)=>make(i+1));
    await Promise.all([q.syncQueueConversations([...batch].reverse()),q.syncQueueConversations(batch)]);
    const rows=await prisma.$queryRaw<{conversationId:string;advisorId:string}[]>`SELECT "conversationId","advisorId" FROM "SocialAdvisorQueue" ORDER BY "conversationId"::int`;
    assert.deepEqual(rows.map(r=>r.advisorId),['c','k','g','c','k','g','c','k','g','c']);
    await q.syncQueueConversations([make(99,'2020-01-01T00:00:00Z')]);
    assert.equal((await q.listAdvisorQueue('c','inbox','',null)).data.length,4);
    await assert.rejects(q.requireSocialQueueAccess({role:'ASESOR',userId:'k'},'messenger','1'),/no está asignada/);
    await q.requireSocialQueueAccess({role:'ADMIN',userId:'admin'},'messenger','1');
    await prisma.$executeRawUnsafe(`INSERT INTO "User" VALUES ('n','new@example.test','New','ASESOR','2026-12-04')`);
    await q.syncQueueConversations([make(11),make(12),make(13)]);
    const added=await prisma.$queryRaw<{advisorId:string}[]>`SELECT "advisorId" FROM "SocialAdvisorQueue" WHERE "conversationId"::int>10 ORDER BY "conversationId"::int`;
    assert.deepEqual(added.map(r=>r.advisorId),['k','g','n']);
    await q.markQueueHumanReply('1','Test');
    assert.equal((await q.listAdvisorQueue('c','pending','',null)).data.length,1);
    await q.syncQueueConversations(batch);
    assert.equal((await q.listAdvisorQueue('c','inbox','',null)).data.length,4);
    const {readInboxResponse}=await import('../src/lib/inbox-response');
    assert.deepEqual(await readInboxResponse(Response.json({data:[]})),{data:[]});
    await assert.rejects(readInboxResponse(new Response('<!DOCTYPE html>',{status:504,headers:{'content-type':'text/html'}})),/tardó demasiado/);
    await assert.rejects(readInboxResponse(Response.json({}, {status:403})),/sesión/);
    await assert.rejects(readInboxResponse(new Response('{',{headers:{'content-type':'application/json'}})),/incompleta/);
    console.log('PASS: concurrent 4/3/3 rotation, idempotency, old-chat exclusion, role ownership, dynamic new advisor, stable assignments, pending list, HTML/auth/JSON recovery');
  } finally {
    await prisma.$disconnect();
    await admin.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.$disconnect();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
