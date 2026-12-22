export const damageAlert=(fault:string)=>/humo|quemad|se calienta|hinchad|chispa|recalient|mojad|sobre\s*cal(?:ent|ient)|exceso de calor/.test(fault.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase());

export function parseCase(text:string){
  const [headline,origin,item,receipt,issue,verification,end,...rest]=text.split(/\r?\n/);
  const h=/^Posventa · (PV-[0-9A-F]{12}) · Solicitud de (cambio|revisión)$/.exec(headline);
  const o=/^Origen (web|messenger|whatsapp) · (.+)$/.exec(origin);
  if(!h||!o||!item?.startsWith("Producto ")||!receipt?.startsWith("Referencia ")||
    !issue?.startsWith("Falla reportada · ")||rest.length||end!=="Pendiente de evaluación técnica."||
    !["Compra web verificada en la cuenta.","Compra pendiente de verificación."].includes(verification))return;
  const fault=issue.slice("Falla reportada · ".length);
  return {number:h[1],action:h[2],source:o[1],category:o[2],code:item.slice(9),receipt:receipt.slice(11),fault,
    verified:verification==="Compra web verificada en la cuenta.",urgent:damageAlert(fault)||o[2]==="Revisión de daños"};
}
export function inboxCase(m:{externalMessageId:string|null;content:string;senderType:string}){
  if(m.senderType!=="CUSTOMER"||!/^shop:case-[a-f0-9]{64}:0$/.test(m.externalMessageId||""))return;
  const row=parseCase(m.content);
  if(row && m.externalMessageId?.toUpperCase().endsWith(row.number.slice(3)+":0"))return row;
}
