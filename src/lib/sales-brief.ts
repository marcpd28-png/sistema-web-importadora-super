import {paymentNotice} from "./astra-wallet";
import {parseCase} from "./after-sales-card";

export type SalesBrief={
  rank:number; order?:string|null; total?:string; items?:string; multiple?:boolean;
  task?:string; destination?:string|null; reported?:string|null;
  evidence?:string; conflict?:boolean; otherTask?:boolean;
};
const clean=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\s+/g," ").trim();
const quick=/^(?:si+|ok(?:ay)?|dale|claro|listo|correcto|de acuerdo|confirmo|perfecto|ya)[!., ]*$/;
const greeting=/^(?:hola+|gracias|buenas(?: noches| tardes)?|buenos dias|saludos)[!., ]*$/;
export function salesCue(brief?:SalesBrief,text=""){
  if(brief?.rank===1)return {rank:1,label:"Verificar abono",action:brief.conflict?
    "Los medios no coinciden. Aclara el pago y revisa la app bancaria.":
    brief.task?.includes("shipping")?"Verifica el abono y cotiza el envío antes de cerrar.":"Comprueba el ingreso en la app antes de cerrar."};
  if(brief?.task==="carton")return {rank:2,label:"Por cajón",action:"Cotiza el precio por cajón."};
  if(brief?.task==="shipping"||brief?.task==="pickup_shipping")return {rank:2,label:"Cotizar envío",action:"Cotiza el envío antes de enviar el total."};
  if(brief?.task==="technical")return {rank:4,label:"Posventa",action:"Revisa la solicitud técnica."};
  const q=clean(text);
  if(/\b(?:no (?:quiero|voy|deseo|pague|he pagado|puedo|lo quiero|me interesa|compro)|cancelar|cancela|anular|anula)\b/.test(q))return;
  const buying=/\b(?:me (?:lo|la|los|las) llevo|quiero (?:comprar|pedir|llevar|[1-9]\d?\b)|me interesa comprar|(?:lo|la) compro|como (?:te |les |se )?pago|como (?:puedo )?pagar|confirmo (?:mi |el )?pedido|pasame (?:tu |el )?(?:qr|yape|cuenta)|me das tu yape|donde pago)\b/.test(q);
  const warranty=/\bgarantia\b/.test(q);
  if(/\b(?:devolucion|reclamo|reembolso|estafa|hacer (?:valer|efectiva) (?:mi |la )?garantia|por garantia|mi garantia)\b/.test(q)||
    warranty&&/\b(?:falla|averia|no funciona|cambiar|reparar|malogrado)\b/.test(q))
    return {rank:4,label:"Posventa",action:"Revisa el caso antes de continuar con la venta."};
  if(warranty&&buying)return {rank:3,label:"Compra y garantía",action:"Verifica la garantía del modelo y confirma la cantidad."};
  if(warranty&&/\b[1-9]\d? (?:unidades|uds)\b/.test(q))return {rank:4,label:"Cantidad y garantía",action:"Comprueba la garantía y la cantidad solicitada."};
  if(warranty)return;
  if(paymentNotice(text)||(!/[?¿]/.test(q)&&/\b(?:ya (?:te |les )?(?:pague|deposite|transferi|yapee|plinee)|te mande el comprobante)\b/.test(q)))
    return {rank:1,label:"Pago reportado",action:"Ubica el pedido y revisa el abono."};
  if(brief?.order||brief?.rank===3)return {rank:3,label:"Pedido pendiente",action:"Revisa el pedido y el estado del pago."};
  if(buying)
    return {rank:3,label:"Quiere comprar",action:"Confirma producto, cantidad y entrega."};
  if(/\b(?:cuanto (?:cuesta|sale) el envio|cotiza(?:me)? el envio|envio a provincia)\b/.test(q))
    return {rank:4,label:"Consulta de envío",action:"Confirma destino y cantidad para cotizar."};
  if(/\b(?:[1-9]\d? (?:unidades|uds)|precio por mayor)\b/.test(q))
    return {rank:4,label:"Consulta de cantidad",action:"Confirma el modelo y cotiza la cantidad solicitada."};
}

export type BriefTurn={text:string;incoming:boolean;kind?:string};
function eventInfo(turn:BriefTurn){
  const text=turn.text.trim();
  if(/^compartí mis datos/i.test(text))return ["Contacto recibido","Consulta qué producto necesita si sigue pendiente."];
  if(/^te comparto mi pedido/i.test(text))return ["Pedido compartido","Revisa el pedido en el chat y confirma los datos."];
  if(/^posventa ·/i.test(text)){
    const info=parseCase(text);
    return [info?"Solicitud de "+info.action+" · "+info.code:"Solicitud de posventa","Revisa la solicitud y su estado de evaluación."];
  }
  const kind=turn.kind?.toUpperCase();
  if(kind==="AUDIO"||/^audio$/i.test(text))return ["Audio recibido","Escucha el audio del cliente."];
  if(kind==="IMAGE"||/^imagen$/i.test(text))return ["Imagen recibida","Revisa la imagen del cliente."];
  if(kind==="VIDEO")return ["Video recibido","Revisa el video del cliente."];
  if(kind==="DOCUMENT"||kind==="FILE")return ["Documento recibido","Revisa el archivo adjunto."];
}
export function summarize(turns:BriefTurn[],brief?:SalesBrief){
  const history=turns.slice(-35).reverse();
  const recent=history.filter(t=>!eventInfo(t)&&(!t.kind||t.kind==="TEXT"))
    .map(t=>({...t,text:t.text.replace(/\s+/g," ").trim()})).filter(t=>t.text);
  const customer=recent.filter(t=>t.incoming);
  const event=customer.length?undefined:history.filter(t=>t.incoming).map(eventInfo).find(Boolean);
  const last=customer[0], short=last&&quick.test(clean(last.text));
  const prompt=short?recent.slice(recent.indexOf(last)+1).find(t=>!t.incoming):undefined;
  const cue=salesCue(brief,recent[0]?.incoming?recent[0].text:"");
  const request=customer.find(t=>!quick.test(clean(t.text))&&!greeting.test(clean(t.text)))??last;
  const quote=recent.find(t=>!t.incoming&&/S\/\s*\d/i.test(t.text)&&!/\b(cuenta|abono|comprobante|yape|plin|pago confirmado)\b/i.test(t.text));
  const detail=customer.find(t=>t!==request&&/\b(unidades|env[ií]o|recojo|provincia|delivery|precio|modelo|quisiera|busco|necesito|quiero|mayor)\b/i.test(t.text));
  const clip=(s:string)=>s.length>145?s.slice(0,142)+"…":s;
  const action=cue?.action??event?.[1]??(recent[0]?.incoming?
    short&&prompt?"Confirma a qué propuesta respondió antes de continuar.":
    last&&greeting.test(clean(last.text))?"Pregunta qué producto necesita.":
    request?"Responde la última consulta del cliente.":undefined:undefined);
  const lines=[
    brief?.order&&["Pedido",brief.order+" · S/ "+brief.total+(brief.task?.includes("shipping")?" sin envío cotizado":"")],
    brief?.items&&["Productos",brief.items],
    brief?.multiple&&["Atención","Hay más de un pedido pendiente. Confirma el código."],
    brief?.otherTask&&["Otra solicitud","Hay una gestión de otro pedido en este chat."],
    brief?.destination&&["Destino",brief.destination],
    brief?.evidence&&["Comprobante",brief.evidence],
    brief?.reported&&["Medio declarado",brief.reported],
    event&&["Actividad",event[0]],
    request&&["Cliente",clip(request.text)],
    !brief?.items&&detail&&["Consulta previa",clip(detail.text)],
    !brief?.items&&quote&&quote!==prompt&&["Último precio enviado",clip(quote.text)],
    prompt&&["Propuesta previa",clip(prompt.text)],
    short&&request!==last&&["Respuesta",clip(last.text)],
    brief?.rank===1&&brief.task?.includes("shipping")&&["Envío","Falta cotizar el envío."],
    action&&["Siguiente paso",action]
  ].filter((x):x is string[]=>Array.isArray(x));
  return {lines,title:cue?.label||brief?.order||event?.[0]||(short&&prompt?"Respuesta breve":request?clip(request.text):"Resumen")};
}
