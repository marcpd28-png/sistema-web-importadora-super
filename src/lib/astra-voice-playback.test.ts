import {test} from "node:test";
import assert from "node:assert/strict";
import {playVoice,mp3Range} from "./advisor-voice";
import {photoSku,corroboratedName,photoQuestion} from "./astra-local-photo";
import {currentBatch,verifiedText} from "./astra-dispatch";
import {defaults} from "./astra-policy";
import {batchDigest} from "./astra-conversation";
import {execFileSync} from "node:child_process";
import ffmpeg from "ffmpeg-static";

test("Reproductor privado convierte OGG, respeta rangos y revisa permisos después de convertir",async()=>{
  const ogg=execFileSync(ffmpeg||"ffmpeg",["-loglevel","error","-f","lavfi","-i","sine=duration=0.5","-c:a","libopus","-f","ogg","pipe:1"],{windowsHide:true});
  const req=(range:string)=>new Request("http://localhost/audio",{headers:{range}});
  const response=await playVoice(new Response(new Uint8Array(ogg)),req("bytes=0-12"),async()=>true);
  assert.equal(response.status,206);
  assert.equal(response.headers.get("content-type"),"audio/mpeg");
  assert.equal((await response.arrayBuffer()).byteLength,13);
  assert.equal((await playVoice(new Response(new Uint8Array(ogg)),req("bytes=0-"),async()=>false)).status,404);
  assert.equal((await playVoice(new Response("<html>"),req("bytes=0-"),async()=>true)).status,415);
  assert.equal(mp3Range(ogg,req("bytes=900000-")).status,416);
  assert.equal(mp3Range(ogg,req("bytes=-5")).headers.get("content-length"),"5");
});
test("La foto debe mostrar un código rotulado sin contradicciones y dos palabras del nombre",()=>{
  assert.equal(photoSku("Código:\nN2564\nMASAJEADOR CERVICAL"),"N2564");
  assert.equal(photoSku("CÓDIGO 02923\nPACK GAMER PROYECTOR HY300"),"02923");
  assert.equal(photoSku("COD: O1150-PINK TABLET BLACKVIEW"),"O1150-PINK");
  assert.equal(photoSku("COD: O1150-PINK TABLET BLACKVIEW COD: O1150-BLUE"),undefined);
  assert.equal(photoSku("COD: O1150-PINK/BLUE TABLET BLACKVIEW"),undefined);
  assert.equal(photoSku("CÓDIGO 02923 PAGO REALIZADO"),undefined);
  assert.match(photoQuestion("tablet")!,/accesorio/);
  assert.equal(photoQuestion("tablet o parlante"),undefined);
  assert.equal(photoQuestion("pago por tablet"),undefined);
  for(const s of ["N2564","COD N2564-BLUE","COD N2564 COD N2565","Yapeaste código N2564","operación 900000 código N2564"])
    assert.equal(photoSku(s),undefined);
  assert.ok(corroboratedName("MASAJEADOR MANITO CERVICAL","masajeador cervical"));
  assert.ok(!corroboratedName("MASAJEADOR MANITO CERVICAL","masajeador negro"));
});
test("Una cotización por audio queda invalidada por un cambio de adjunto o por voz deshabilitada",async()=>{
  const turn={id:"x",content:"",senderType:"CUSTOMER",direction:"INBOUND",messageType:"TEXT",status:"sent",createdAt:new Date(10000),media:{kind:"audio",id:"audio1"}} as const;
  const ev={medium:"audio" as const,mediaQuote:{code:"N2564",attachmentId:"audio1"},products:[],history:0,writer:"",reason:"",batchDigest:batchDigest([turn])};
  const job={channel:"WHATSAPP",conversationId:"chat",messageId:"x"};
  assert.equal(currentBatch(job,[turn],new Date(0),ev,12,18000,new Date(0)),"precio N2564");
  assert.equal(currentBatch(job,[{...turn,media:{kind:"audio",id:"new"}}],new Date(0),ev,12,18000,new Date(0)),undefined);
  assert.equal(await verifiedText(ev,{...defaults,voice:false},"precio N2564"),undefined);
});
