import {test} from "node:test";
import {strict as assert} from "node:assert";
import {EventEmitter} from "node:events";
import {DatabaseSync} from "node:sqlite";
import {destination,journal,groupName,accepted} from "./delivery.mjs";

const group={subject:groupName,id:"123456@g.us"};
const files=[{document:Buffer.from("PDF")},{image:Buffer.from("photo")}];
test("grupo exacto, único y fijado por identificador",()=>{
  assert.equal(destination([group]),group.id);
  assert.equal(destination([group],"12@g.us"),null);
  assert.equal(destination([group,group]),null);
  assert.equal(destination([{...group,subject:"Ventas"}]),null);
  assert.equal(destination([{...group,id:"123@s.whatsapp.net"}]),null);
});
test("acepta dos archivos una vez incluso con solicitudes simultáneas y reinicio",async()=>{
  const db=new DatabaseSync(":memory:");
  const j=journal(db);
  const seen=[];
  const send=async f=>{seen.push(f);return true;};
  await Promise.all([j.deliver("a",files,send),j.deliver("a",files,send)]);
  assert.equal(await journal(db).deliver("a",files,send),"sent");
  assert.deepEqual(seen,files);
  await assert.rejects(j.deliver("b",[files[0]],send));
  assert.equal(j.read("b"),undefined);
});
test("ante un resultado incierto no duplica el PDF ni el comprobante",async()=>{
  const db=new DatabaseSync(":memory:");
  const j=journal(db);
  for(const i of [1,2]){
    let n=0;
    const send=async()=>{if(++n===i)throw Error("lost");return true;};
    await j.deliver(String(i),files,send);
    assert.equal(await journal(db).deliver(String(i),files,send),i===1?"sending_pdf":"sending_proof");
    assert.equal(n,i);
  }
});
test("exige acuse del servidor correspondiente al mensaje y al grupo",async()=>{
  for(const mode of ["ok","error","another","timeout","wrong-chat"]){
    const ws=new EventEmitter();
    const mock={ws,sendMessage:async(jid,msg,{messageId:id})=>{
      if(mode!=="timeout")ws.emit("CB:ack,class:message",{attrs:{class:"message",id:mode==="another"?"other":id,error:mode==="error"?"403":null}});
      return {key:{id,remoteJid:mode==="wrong-chat"?"other":jid}};
    }};
    assert.equal(await accepted(mock,group.id,files[0],"id",30),mode==="ok");
    assert.equal(ws.listenerCount("CB:ack,class:message"),0);
  }
});
