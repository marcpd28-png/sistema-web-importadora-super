export type SalesBrief={
  rank:number; order?:string|null; total?:string; items?:string; multiple?:boolean;
  task?:string; destination?:string|null; reported?:string|null;
};
export function salesCue(brief?:SalesBrief,text=""){
  if(brief?.rank===1)return {rank:1,label:"Verificar abono",action:"Comprueba el ingreso en la app antes de cerrar."};
  if(brief?.task==="carton")return {rank:2,label:"Por cajón",action:"Cotiza el precio por cajón."};
  if(brief?.task==="shipping"||brief?.task==="pickup_shipping")return {rank:2,label:"Cotizar envío",action:"Cotiza el envío antes de enviar el total."};
  if(brief?.task==="technical")return {rank:4,label:"Posventa",action:"Revisa la solicitud técnica."};
  if(brief?.order||brief?.rank===3)return {rank:3,label:"Pedido pendiente",action:"Revisa el pedido y el estado del pago."};
  const q=text.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  if(/\b(no|cancelar|cancela|devolucion|reclamo|garantia|reembolso|anular)\b/.test(q))return;
  if(/\b(ya pague|ya deposite|ya transferi|ya yapee|ya plinee|te mande el comprobante)\b/.test(q))
    return {rank:1,label:"Pago reportado",action:"Ubica el pedido y revisa el abono."};
  if(/\b(me lo llevo|quiero comprar|lo compro|como pago|confirmo (?:mi |el )?pedido|pasame (?:tu |el )?(?:qr|yape|cuenta)|donde pago)\b/.test(q))
    return {rank:3,label:"Quiere comprar",action:"Confirma producto, cantidad y entrega."};
  if(/\b(cuanto (?:cuesta|sale) el envio|cotiza(?:me)? el envio|envio a provincia)\b/.test(q))
    return {rank:4,label:"Consulta de envío",action:"Confirma destino y cantidad para cotizar."};
}

export function summarize(turns:{text:string;incoming:boolean}[],brief?:SalesBrief){
  const recent=turns.slice(-35).reverse().map(t=>({...t,text:t.text.replace(/\s+/g," ").trim()}))
    .filter(t=>t.text&&!/^(?:compartí mis datos|posventa ·|te comparto mi pedido|imagen$|audio$)/i.test(t.text));
  const customer=recent.filter(t=>t.incoming);
  const cue=salesCue(brief,recent[0]?.incoming?recent[0].text:"");
  const request=customer.find(t=>!(/^(?:hola|si|sí|ok|gracias|listo|buenas)[!., ]*$/i.test(t.text)));
  const quote=recent.find(t=>!t.incoming&&/S\/\s*\d/i.test(t.text)&&!/\b(cuenta|abono|comprobante|yape|plin)\b/i.test(t.text));
  const detail=customer.find(t=>t!==request&&/\b(unidades|env[ií]o|recojo|provincia|delivery|precio|modelo|quisiera|busco|necesito|quiero|mayor)\b/i.test(t.text));
  const clip=(s:string)=>s.length>145?s.slice(0,142)+"…":s;
  const lines=[
    brief?.order&&["Pedido",brief.order+" · S/ "+brief.total+(brief.task?.includes("shipping")?" sin envío cotizado":"")],
    brief?.items&&["Productos",brief.items],
    brief?.multiple&&["Atención","Hay más de un pedido pendiente. Confirma el código."],
    brief?.destination&&["Destino",brief.destination],
    brief?.reported&&["Medio declarado",brief.reported],
    request&&["Cliente",clip(request.text)],
    !brief?.items&&detail&&["Consulta previa",clip(detail.text)],
    !brief?.items&&quote&&["Último precio enviado",clip(quote.text)],
    brief?.rank===1&&brief.task?.includes("shipping")&&["Envío","Falta cotizar el envío."],
    cue&&["Siguiente paso",cue.action]
  ].filter((x):x is string[]=>Array.isArray(x));
  return {lines,title:cue?.label||brief?.order||(request?clip(request.text):"Resumen")};
}
