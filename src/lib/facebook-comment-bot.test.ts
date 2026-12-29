import test from "node:test";
import assert from "node:assert/strict";
import {setFacebookCommentBot} from "./facebook-comments";

test("El botón de comentarios comprueba el hilo, cambia solo su bot y verifica el resultado sin publicar",async t=>{
  const old=global.fetch;
  const previous={...process.env};
  process.env.SOCIAL_INBOX_API_TOKEN="mock";
  process.env.FACEBOOK_COMMENTS_SERVICE_TOKEN="mock";
  t.after(()=>{
    global.fetch=old;
    for(const key of ["SOCIAL_INBOX_API_TOKEN","FACEBOOK_COMMENTS_SERVICE_TOKEN"]) {
      if(previous[key]===undefined)delete process.env[key];
      else process.env[key]=previous[key];
    }
  });
  let botEnabled=true, confirmed=true, mutations=0;
  global.fetch=async(input,init)=>{
    const path=new URL(String(input)).pathname;
    if(path==="/threads/42")return Response.json({id:"42",inboxId:"4",contactInboxId:"11",postId:"5",botEnabled});
    if(path==="/threads/43")return Response.json({error:"Otro canal"},{status:404});
    mutations++;
    assert.match(path,/^\/.*conversations\/42\/(enable|disable)-bot$/);
    assert.equal(init?.method,"POST");
    assert.equal(init?.body,"{}");
    if(confirmed)botEnabled=path.endsWith("/enable-bot");
    return Response.json({success:true});
  };
  await assert.rejects(setFacebookCommentBot("43",false,"a"),/Otro canal/);
  await assert.rejects(setFacebookCommentBot("../42",false,"b"));
  assert.equal(mutations,0);
  assert.deepEqual(await setFacebookCommentBot("42",false,"c"),{botEnabled:false});
  await setFacebookCommentBot("42",false,"c");
  assert.equal(mutations,1);
  assert.deepEqual(await setFacebookCommentBot("42",true,"d"),{botEnabled:true});
  confirmed=false;
  await assert.rejects(setFacebookCommentBot("42",false,"e"),/confirmó/);
  assert.equal(mutations,3);
});
