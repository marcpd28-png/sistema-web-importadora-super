import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const {PrismaClient}=createRequire(process.cwd()+'/package.json')('@prisma/client');
const db=new PrismaClient();
const apply=process.argv.includes('--apply');
try {
  const before={
    conversations:await db.conversation.count({where:{channel:'WHATSAPP'}}),
    messages:await db.chatMessage.count({where:{conversation:{channel:'WHATSAPP'}}}),
    contacts:await db.chatContact.count({where:{channel:'WHATSAPP'}}),
  };
  const media=await db.chatMessage.findMany({where:{conversation:{channel:'WHATSAPP'},mediaUrl:{not:null}},select:{mediaUrl:true},distinct:['mediaUrl']});
  const prefixes={},localUrls=[];
  for(const {mediaUrl} of media){
    try{const u=new URL(mediaUrl);if(u.hostname==='tiendavirtualsuper.com'){
      const prefix=u.pathname.split('/').slice(0,3).join('/');prefixes[prefix]=(prefixes[prefix]||0)+1;
      if(/^\/uploads\/(documents|communications)\//.test(u.pathname))localUrls.push({url:mediaUrl,pathname:u.pathname});
    }}catch{}
  }
  console.log(JSON.stringify({mode:apply?'apply':'audit',before,ownedMediaPrefixes:prefixes,localUploadUrls:localUrls.length}));
  if(!apply)process.exitCode=0;
  else {
    // Commit the ingestion guards before the longer purge so ordinary inbox
    // reads are not held behind an ALTER TABLE lock during deletion.
    for(const table of ['Conversation','ChatContact']){
      const constraint=table+'_whatsapp_retired';
      const existing=await db.$queryRawUnsafe('SELECT 1 FROM pg_constraint WHERE conname=$1',constraint);
      if(!existing.length)await db.$transaction(async tx=>{
        await tx.$executeRawUnsafe(`SET LOCAL lock_timeout='5s'`);
        await tx.$executeRawUnsafe(`ALTER TABLE "${table}" ADD CONSTRAINT "${constraint}" CHECK (channel <> 'WHATSAPP') NOT VALID`);
      });
    }
    const removed=await db.$transaction(async tx=>{
      await tx.$executeRawUnsafe(`SET LOCAL lock_timeout='5s'`);
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout='150s'`);
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE retired_wa_conversations ON COMMIT DROP AS SELECT id,"contactId" FROM "Conversation" WHERE channel='WHATSAPP'`);
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE retired_wa_contacts ON COMMIT DROP AS SELECT id FROM "ChatContact" c WHERE (channel='WHATSAPP' OR id IN (SELECT "contactId" FROM retired_wa_conversations)) AND NOT EXISTS (SELECT 1 FROM "Conversation" other WHERE other."contactId"=c.id AND other.channel <> 'WHATSAPP')`);
      const logs=await tx.$executeRawUnsafe(`DELETE FROM "ShopAssistantLog" WHERE "sessionId" IN (SELECT id FROM retired_wa_conversations)`);
      const ai=await tx.$executeRawUnsafe(`DELETE FROM "RockyAiConversation" WHERE lower(channel)='whatsapp'`);
      const events=await tx.superBotEvent.deleteMany({where:{channel:{equals:'whatsapp',mode:'insensitive'}}});
      await tx.$executeRawUnsafe(`DELETE FROM "SocialAdvisorQueue" WHERE lower(channel)='whatsapp'`);
      await tx.$executeRawUnsafe(`DELETE FROM "SocialAdvisorQueueState" WHERE lower(channel)='whatsapp'`);
      const conversations=await tx.conversation.deleteMany({where:{channel:'WHATSAPP'}});
      const contacts=await tx.$executeRawUnsafe(`DELETE FROM "ChatContact" WHERE id IN (SELECT id FROM retired_wa_contacts)`);
      return {conversations:conversations.count,contacts,events:events.count,ai,logs};
    },{timeout:180000,maxWait:10000});
    for(const table of ['Conversation','ChatContact'])await db.$executeRawUnsafe(`ALTER TABLE "${table}" VALIDATE CONSTRAINT "${table}_whatsapp_retired"`);
    const after=await db.conversation.groupBy({by:['channel'],_count:true});
    console.log(JSON.stringify({removed,after,remainingWhatsAppMessages:await db.chatMessage.count({where:{conversation:{channel:'WHATSAPP'}}})}));
    // Remove only application uploads with no surviving message or catalog reference.
    // Product assets and generated catalogs outside /uploads/ remain shared assets.
    const publicRoot=fs.realpathSync('public');
    let deletedFiles=0,sharedFiles=0,missingFiles=0;
    const urlColumns=await db.$queryRawUnsafe(`SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND data_type IN ('text','character varying') AND (column_name ILIKE '%url%' OR column_name IN ('content','avatar'))`);
    const possibleUrls=localUrls.flatMap(item=>[item.url,item.pathname]);
    const referenced=new Set();
    if(possibleUrls.length)for(const {table_name,column_name} of urlColumns){
      if(!/^[A-Za-z0-9_]+$/.test(table_name)||!/^[A-Za-z0-9_]+$/.test(column_name))continue;
      const rows=await db.$queryRawUnsafe(`SELECT "${column_name}" AS value FROM "${table_name}" WHERE "${column_name}" = ANY($1::text[])`,possibleUrls);
      for(const row of rows)referenced.add(row.value);
    }
    for(const item of localUrls){
      const relative=decodeURIComponent(item.pathname).replace(/^\//,'');
      const file=path.resolve(publicRoot,relative);
      if(!file.startsWith(publicRoot+path.sep)||!fs.existsSync(file)){missingFiles++;continue;}
      const real=fs.realpathSync(file),uploadRoot=fs.realpathSync(path.join(publicRoot,'uploads'));
      if(!real.startsWith(uploadRoot+path.sep)||!fs.statSync(real).isFile())throw Error('Unsafe upload path');
      const shared=referenced.has(item.url)||referenced.has(item.pathname);
      if(shared){sharedFiles++;continue;}
      fs.unlinkSync(real);deletedFiles++;
    }
    console.log(JSON.stringify({uploads:{deletedFiles,sharedFiles,missingFiles}}));
    for(const table of ['ChatMessage','Conversation','ChatContact'])await db.$executeRawUnsafe(`VACUUM (ANALYZE) "${table}"`);
    console.log('PURGE_VERIFIED');
  }
} finally {await db.$disconnect();}
