import { testWebContact } from "./web-contact.fixture";
import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {prisma as db} from "./prisma";
import {controlSocial,assertSocialOwner} from "./social-control";
import {claimConversation,updateConversation,resumeChat,isAdvisorConversationAccessible,getConversations,getConversationsSchema} from "./messages-service";
import {createShopAssistantLog} from "./shop-assistant-log";
import {webIdentity} from "./web-inbox";

const url=new URL(process.env.DATABASE_URL||"https://invalid");
const local=url.hostname==="127.0.0.1"&&url.searchParams.get("schema")==="desk_control_test";
test("Leer, tomar, excluir una segunda asesora y devolver en los cuatro canales",{skip:!local},async t=>{
  const a={role:"ASESOR",userId:randomUUID()},b={role:"ASESOR",userId:randomUUID()};
  const sessionId=randomUUID(),uid=String(Date.now()),real=global.fetch;
  const web=webIdentity(sessionId,"").conversationId;
  const ids=[a.userId,b.userId];
  const wa=randomUUID();
  t.after(async()=>{
    global.fetch=real;
    await db.advisorTool.deleteMany({where:{ownerId:{in:ids}}});
    await db.socialAdvisorQueue.deleteMany({where:{conversationId:uid}});
    await db.chatContact.deleteMany({where:{conversations:{some:{id:{in:[web,wa]}}}}});
    await db.shopAssistantLog.deleteMany({where:{sessionId}});
    await db.user.deleteMany({where:{id:{in:ids}}});
    await db.$disconnect();
  });
  for(const id of ids)await db.user.create({data:{id,name:"Demo",role:"ASESOR",email:id+"@example.invalid",passwordHash:"disabled"}});
  for(const channel of ["WHATSAPP","WHATSAPP_VENTAS","WEB"])await db.astraDeliveryChannel.upsert({
    where:{channel},create:{channel,enabledFrom:new Date(0)},update:{enabledFrom:new Date(0)}});
  await createShopAssistantLog({sessionId,userMessage:"Compartí mis datos de contacto."},testWebContact(sessionId));
  await createShopAssistantLog({sessionId,userMessage:"Hola",finalReply:""});
  await db.conversation.create({data:{id:wa,channel:"WHATSAPP",botEnabled:true,status:"REQUIERE_ASESOR",contact:{create:{externalId:"test-"+wa,name:"Demo",channel:"WHATSAPP"}}}});
  for (const id of [web,wa]){
    await updateConversation(id,{markAsRead:true});
    const get=()=>db.conversation.findUniqueOrThrow({where:{id}});
    assert.equal((await get()).botEnabled,true);
    assert.equal((await get()).assignedUserId,null);
    const results=await Promise.allSettled(ids.map(actor=>claimConversation(id,actor)));
    assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
    const owner=(await get()).assignedUserId!;
    assert.equal((await get()).botEnabled,false);
    const filtered=getConversationsSchema.parse({channel:id===web?"WEB":"WHATSAPP",openConversationId:id,unreadOnly:true,botEnabled:true});
    assert.equal((await getConversations(filtered,{advisorId:owner})).openConversation?.id,id);
    assert.equal((await getConversations(filtered,{advisorId:ids.find(x=>x!==owner)!})).openConversation,undefined);
    await assert.rejects(resumeChat(id,ids.find(x=>x!==owner)!));
    await resumeChat(id,owner);
    assert.equal((await get()).botEnabled,true);
    assert.equal((await get()).assignedUserId,null);
    // An advisor may return a chat before Superbot's very first reply.
    assert.equal(await isAdvisorConversationAccessible(id,owner),true);
    await claimConversation(id,owner);
    assert.equal(await isAdvisorConversationAccessible(id,ids.find(x=>x!==owner)!),false);
    await resumeChat(id,owner);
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
    await db.socialAdvisorQueue.create({data:{channel,conversationId:uid,name:"Demo",botEnabled:true,advisorId:a.userId,createdAt:new Date(),lastActivityAt:new Date()}});
    await controlSocial(a,channel,uid,"read");
    await assert.rejects(assertSocialOwner(a,channel,uid));
    assert.equal(calls,0);
    await controlSocial(a,channel,uid,"take");
    assert.equal(calls,3,"Validar canal, pausar y confirmar");
    assert.equal(enabled,false);
    await assertSocialOwner(a,channel,uid);
    await assert.rejects(controlSocial(b,channel,uid,"take"));
    await assert.rejects(controlSocial(b,channel,uid,"resume"));
    const beforeResume=calls;
    await controlSocial(a,channel,uid,"resume");
    assert.equal(calls-beforeResume,3,"Validar canal, reactivar y confirmar");
    assert.equal(enabled,true);
    await assert.rejects(assertSocialOwner(a,channel,uid));
  }
});
