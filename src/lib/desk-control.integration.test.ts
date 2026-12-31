import { testWebContact } from "./web-contact.fixture";
import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {prisma as db} from "./prisma";
import {controlSocial,assertSocialOwner,assertSocialResponder} from "./social-control";
import {queueAdvisor} from "./astra-handoff";
import {deskPrefix} from "./erp-quote-document";
import {listAdvisorQueue,requireSocialQueueAccess} from "./social-advisor-queue";
import {sendInternalMessage,releaseWebChat,claimConversation,updateConversation,resumeChat,isAdvisorConversationAccessible,getConversations,getConversationsSchema} from "./messages-service";
import {createShopAssistantLog} from "./shop-assistant-log";
import {webIdentity} from "./web-inbox";
import { getDeskPanelPreferences, saveDeskPanelCollapsed, saveDeskTabOrder } from "./desk-panel-preference";
import { defaultDeskTabs } from "./desk-tab-order";

const url=new URL(process.env.DATABASE_URL||"https://invalid");
const local=url.hostname==="127.0.0.1"&&url.searchParams.get("schema")==="desk_control_test";
test("La vista del panel se recupera por asesora y se puede volver a abrir", { skip: !local }, async t => {
  const a = randomUUID(), b = randomUUID();
  t.after(async () => {
    await db.advisorTool.deleteMany({ where: { ownerId: { in: [a, b] } } });
  });
  assert.deepEqual(await getDeskPanelPreferences(a), { collapsed: false, order: defaultDeskTabs });
  const order = ["sale", "customer", "products"] as const;
  await saveDeskTabOrder(a, [...order]);
  await saveDeskPanelCollapsed(a, true);
  await saveDeskPanelCollapsed(a, true);
  assert.deepEqual(await getDeskPanelPreferences(a), { collapsed: true, order });
  assert.deepEqual(await getDeskPanelPreferences(b), { collapsed: false, order: defaultDeskTabs });
  await saveDeskPanelCollapsed(b, true);
  await saveDeskPanelCollapsed(a, false);
  assert.deepEqual(await getDeskPanelPreferences(a), { collapsed: false, order });
  assert.deepEqual(await getDeskPanelPreferences(b), { collapsed: true, order: defaultDeskTabs });
  await db.advisorTool.updateMany({ where: { ownerId: a, kind: "customer-tabs" }, data: { body: "sale,sale,sale" } });
  assert.deepEqual((await getDeskPanelPreferences(a)).order, defaultDeskTabs);
});

test("Leer, tomar, excluir una segunda asesora y devolver en los cuatro canales",{skip:!local},async t=>{
  const a={role:"ASESOR",userId:randomUUID()},b={role:"ASESOR",userId:randomUUID()};
  const sessionId=randomUUID(),uid=String(Date.now()),real=global.fetch;
  const web=webIdentity(sessionId,"").conversationId;
  const admin={role:"ADMIN" as const,userId:randomUUID()};
  const ids=[a.userId,b.userId];
  const wa=randomUUID();
  const quoteId=deskPrefix({channel:"WEB",conversationId:web})+"test";
  t.after(async()=>{
    global.fetch=real;
    await db.quote.deleteMany({where:{id:quoteId}});
    await db.astraHandoff.deleteMany({where:{conversationId:{in:[web,wa,uid]}}});
    await db.advisorTool.deleteMany({where:{ownerId:{in:ids}}});
    await db.socialAdvisorQueue.deleteMany({where:{conversationId:uid}});
    await db.chatContact.deleteMany({where:{conversations:{some:{id:{in:[web,wa]}}}}});
    await db.shopAssistantLog.deleteMany({where:{sessionId}});
    await db.user.deleteMany({where:{id:{in:[...ids,admin.userId]}}});
    await db.$disconnect();
  });
  for(const id of [...ids,admin.userId])await db.user.create({data:{id,name:"Demo",role:id===admin.userId?"ADMIN":"ASESOR",email:id+"@example.invalid",passwordHash:"disabled"}});
  for(const channel of ["WHATSAPP","WHATSAPP_VENTAS","WEB"])await db.astraDeliveryChannel.upsert({
    where:{channel},create:{channel,enabledFrom:new Date(0)},update:{enabledFrom:new Date(0)}});
  await createShopAssistantLog({sessionId,userMessage:"Compartí mis datos de contacto."},testWebContact(sessionId));
  await createShopAssistantLog({sessionId,userMessage:"Hola",finalReply:""});
  await db.conversation.create({data:{id:wa,channel:"WHATSAPP",botEnabled:true,status:"REQUIERE_ASESOR",contact:{create:{externalId:"test-"+wa,name:"Demo",channel:"WHATSAPP"}}}});
  for (const id of [web,wa]){
    const get=()=>db.conversation.findUniqueOrThrow({where:{id}});
    await db.conversation.update({where:{id},data:{unreadCount:3,replyPendingSince:new Date()}});
    const before=await get();
    await updateConversation(id,{markAsRead:true});
    await updateConversation(id,{markAsRead:true},a.userId);
    assert.deepEqual(await get(),before);
    await db.$transaction(tx=>queueAdvisor(tx,{channel:id===web?"WEB":"WHATSAPP",conversationId:id,id,kind:"carton"}));
    assert.equal((await get()).botEnabled,false);
    assert.equal((await get()).assignedUserId,null);
    const results=await Promise.allSettled(ids.map(actor=>claimConversation(id,actor)));
    assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
    const owner=(await get()).assignedUserId!;
    assert.equal((await get()).botEnabled,false);
    const filtered=getConversationsSchema.parse({channel:id===web?"WEB":"WHATSAPP",openConversationId:id,unreadOnly:true,botEnabled:true});
    assert.equal((await getConversations(filtered,{advisorId:owner})).openConversation?.id,id);
    assert.equal((await getConversations(filtered,{advisorId:ids.find(x=>x!==owner)!})).openConversation,undefined);
    assert.equal((await db.astraHandoff.findUniqueOrThrow({where:{id}})).advisorId,owner);
    await assert.rejects(releaseWebChat(id,owner),/pendiente/);
    const assigned = await get();
    assert.equal((await claimConversation(id,admin.userId,{admin:true})).assignedUserId,owner);
    assert.deepEqual(await get(),assigned);
    assert.equal((await db.astraHandoff.findUniqueOrThrow({where:{id}})).advisorId,owner);
    await assert.rejects(releaseWebChat(id,admin.userId));
    await assert.rejects(resumeChat(id,admin.userId));
    if (id === web) {
      const reply = (actor:string, adminReply=false) => sendInternalMessage(id,
        {type:"TEXT",requestId:randomUUID(),content:"Prueba compartida"},actor,
        {admin:adminReply});
      await assert.rejects(reply(ids.find(x=>x!==owner)!));
      const sent = await reply(admin.userId,true);
      assert.equal((sent.metadata as {agentId:string}).agentId,admin.userId);
      await reply(owner);
      assert.equal((await get()).assignedUserId,owner);
      assert.equal((await get()).botEnabled,false);
    }
    await assert.rejects(resumeChat(id,ids.find(x=>x!==owner)!));
    await resumeChat(id,owner);
    assert.equal((await get()).botEnabled,true);
    assert.equal((await get()).assignedUserId,null);
    const pending=await db.astraHandoff.findUniqueOrThrow({where:{id}});
    assert.equal(pending.closedAt,null);
    assert.equal(pending.advisorId,null);
    // An advisor may return a chat before Superbot's very first reply.
    assert.equal(await isAdvisorConversationAccessible(id,owner),true);
    await claimConversation(id,owner);
    assert.equal(await isAdvisorConversationAccessible(id,ids.find(x=>x!==owner)!),false);
    assert.equal((await db.astraHandoff.findUniqueOrThrow({where:{id}})).advisorId,owner);
    await db.astraHandoff.update({where:{id},data:{closedAt:new Date()}});
    if(id===web){
      await db.quote.create({data:{id:quoteId,customerName:"Demo",customerPhone:"000000000",total:10}});
      await assert.rejects(releaseWebChat(id,owner),/pendiente/);
    }
    await resumeChat(id,owner);
    if(id===web){
      assert.equal((await get()).botEnabled,true);
      assert.equal((await db.quote.findUniqueOrThrow({where:{id:quoteId}})).status,"PENDING");
    }
  }
  process.env.SOCIAL_INBOX_API_TOKEN="mock";
  for(const channel of ["messenger","tiktok"] as const){
    let enabled=true,calls=0;
    global.fetch=async input=>{
      calls++;
      if(String(input).endsWith("/disable-bot")){enabled=false;return Response.json({success:true})}
      if(String(input).endsWith("/enable-bot")){enabled=true;return Response.json({success:true})}
      assert.ok(String(input).endsWith("/"+uid));
      return Response.json({data:{id:uid,botEnabled:enabled,contactInboxes:[{id:"1",inboxId:"456",channel}]}});
    };
    await db.socialAdvisorQueue.create({data:{channel,conversationId:uid,name:"Demo",botEnabled:true,advisorId:null,needsReply:true,pendingSince:new Date(),createdAt:new Date(),lastActivityAt:new Date()}});
    const list=(viewer:string)=>listAdvisorQueue(channel==="messenger"?viewer:{shared:channel,viewer},"unanswered","",null);
    const queue=()=>db.socialAdvisorQueue.findUniqueOrThrow({where:{channel_conversationId:{channel,conversationId:uid}}});
    const before=await queue();
    await controlSocial({role:"ADMIN",userId:"admin"},channel,uid,"read");
    await controlSocial(a,channel,uid,"read");
    assert.deepEqual(await queue(),before);
    assert.equal((await list(a.userId)).replyCounts.total,1);
    assert.equal((await list(b.userId)).replyCounts.total,1);
    await assert.rejects(assertSocialOwner(a,channel,uid));
    assert.equal(calls,0);
    const claims=await Promise.allSettled([a,b].map(actor=>controlSocial(actor,channel,uid,"take")));
    assert.equal(claims.filter(c=>c.status==="fulfilled").length,1);
    const owner=claims[0].status==="fulfilled"?a:b;
    const other=owner===a?b:a;
    assert.equal((await queue()).advisorId,owner.userId);
    assert.deepEqual((await queue()).pendingSince,before.pendingSince);
    assert.equal((await list(other.userId)).replyCounts.total,0);
    await assert.rejects(requireSocialQueueAccess(other,channel,uid));
    assert.equal(calls,3,"Validar canal, pausar y confirmar");
    assert.equal(enabled,false);
    const assigned=await queue();
    const joined=await controlSocial(admin,channel,uid,"take");
    assert.equal(joined.other,true);
    assert.equal(joined.mine,false);
    assert.equal(calls,3,"Compartir no cambia el control del bot");
    assert.deepEqual(await queue(),assigned);
    await assertSocialResponder(admin,channel,uid);
    await assert.rejects(assertSocialOwner(admin,channel,uid));
    await assertSocialOwner(owner,channel,uid);
    await assert.rejects(assertSocialResponder(other,channel,uid));
    await assert.rejects(controlSocial(admin,channel,uid,"finish"));
    await assert.rejects(controlSocial(admin,channel,uid,"resume"));
    enabled=true;
    await assert.rejects(assertSocialResponder(admin,channel,uid),/Superbot sigue activo/);
    enabled=false;
    await assert.rejects(controlSocial(other,channel,uid,"take"));
    await assert.rejects(controlSocial(other,channel,uid,"resume"));
    if(channel==="messenger"){
      await db.astraHandoff.create({data:{id:uid,channel:"MESSENGER",conversationId:uid,advisorId:owner.userId,kind:"carton"}});
      await assert.rejects(controlSocial(owner,channel,uid,"finish"),/pendiente/);
    }
    const beforeResume=calls;
    await controlSocial(owner,channel,uid,"resume");
    assert.equal(calls-beforeResume,3,"Validar canal, reactivar y confirmar");
    assert.equal(enabled,true);
    await assert.rejects(assertSocialOwner(owner,channel,uid));
    await assert.rejects(assertSocialResponder(admin,channel,uid));
    assert.equal((await queue()).advisorId,null);
    await controlSocial(other,channel,uid,"take");
    if(channel==="messenger"){
      const pending=await db.astraHandoff.findUniqueOrThrow({where:{id:uid}});
      assert.equal(pending.closedAt,null);
      assert.equal(pending.advisorId,other.userId);
      await db.astraHandoff.update({where:{id:uid},data:{closedAt:new Date()}});
    }
    await controlSocial(other,channel,uid,"finish");
    assert.equal((await queue()).advisorId,null);
    assert.equal(enabled,false);
  }
});
