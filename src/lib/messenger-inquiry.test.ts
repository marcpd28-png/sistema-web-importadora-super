import assert from "node:assert/strict";
import test from "node:test";
import { attachmentInquiry, greetingInquiry, greetMessengerReply, messengerFirstName, messengerInquiry } from "./messenger-inquiry";
import type { SocialMessage } from "./social-inbox";
test("saluda con el primer nombre del perfil sin exponer apellidos ni usar marcadores", () => {
  assert.equal(messengerFirstName({firstName:"LUCÍA",fullName:"Otro Nombre"}), "Lucía");
  assert.equal(messengerFirstName({firstName:"Cliente",fullName:"Lucía Pérez"}), "Lucía");
  assert.equal(messengerFirstName({fullName:"@lucia",lastName:"Pérez"}), "");
  assert.equal(messengerFirstName({fullName:"Cliente sin nombre"}), "");
  const text = "Continúa tu consulta en nuestro chat de ventas.";
  assert.equal(greetMessengerReply(text, "Lucía"), "¡Hola, Lucía! " + text);
  assert.equal(greetMessengerReply(text, ""), text);
  assert.equal(greetMessengerReply("¡Hola! Ya estás en el chat.", "Lucía"), "¡Hola, Lucía! Ya estás en el chat.");
});

function incoming(text:string,id:string):SocialMessage {
  return {id,text,contactInboxId:"1",createdAt:new Date(1700000000000+Number(id)*1000).toISOString(),
    messageType:"incoming",sendError:null,deletedAt:null};
}
test("un enlace por turno conserva el tema anterior incluso si llegan juntos",()=>{
  const rows=[incoming("¿Tienen catálogo de drones?","4"),incoming("¿Me pasas el catálogo?","3"),
    {...incoming("Continúa en el chat de ventas","2"),messageType:"outgoing"},incoming("Busco parlantes","1")];
  assert.equal(messengerInquiry(rows,"1",12),"Busco parlantes");
  assert.equal(messengerInquiry(rows,"3",12),"Catálogo de parlante");
  assert.equal(messengerInquiry(rows,"4",12),"¿Tienen catálogo de drones?");
});
test("respeta el presupuesto y descarta turnos borrados y referencias vencidas",()=>{
  const first=incoming("busco parlantes","1");
  const second=incoming("hasta 200 soles","2");
  assert.equal(messengerInquiry([second,first],"2",6),"Catálogo de parlante hasta 200 soles");
  assert.equal(messengerInquiry([{...first,deletedAt:first.createdAt}],"1",8),undefined);
  const follow=incoming("¿Me pasas el catálogo?","2");
  assert.equal(messengerInquiry([follow,{...first,createdAt:"2020-01-01T00:00:00Z"}],"2",6),"Ver catálogo");
});
test("una consulta nueva no hereda el producto anterior ni comparte datos de pago",()=>{
  const ask=(q:string)=>messengerInquiry([incoming(q,"2"),incoming("Busco parlantes","1")],"2",12);
  assert.equal(ask("¿A qué hora abren?"),"Horario de atención");
  assert.equal(ask("ya pagué por Yape al 987654321"),"Consulta sobre pagos");
  assert.equal(ask("Hola"),greetingInquiry);
  assert.equal(messengerInquiry([{...incoming("","1"),attachments:[{id:"x",name:null,url:null}]}],"1",8),attachmentInquiry);
});

test("conserva la consulta completa y el modelo al pedir fotos después", () => {
  const question = "¿Tienen fotos de parlantes JBL negros hasta 200 soles?";
  assert.equal(messengerInquiry([incoming(question,"1")],"1",8),question);
  const ask = incoming("fotos","4");
  const prior = incoming("Precio del robot Eilik","1");
  const otherInbox = {...incoming("Busco parlantes","3"),contactInboxId:"2"};
  assert.equal(messengerInquiry([ask,otherInbox,incoming("Hola","2"),prior],"4",8),"Fotos de robot Eilik");
  assert.equal(messengerInquiry([incoming("¿Me pasas fotos?","4"),incoming("O894-NEGRO","1")],"4",8),"Fotos de O894-NEGRO");
  assert.equal(messengerInquiry([ask,otherInbox],"4",8),greetingInquiry);
  assert.equal(messengerInquiry([ask],"4",8,"O894-NEGRO"),"Fotos de O894-NEGRO");
  assert.equal(messengerInquiry([incoming("O894-NEGRO stock","1")],"1",8,"O894-NEGRO"),"Stock de O894-NEGRO");
});
