import {z} from "zod";

const fold=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
export const fieldsSchema=z.object({
  amountCents:z.number().int().positive().nullable(),
  operation:z.string().regex(/^[A-Z0-9-]{6,32}$/).nullable(),
  bank:z.enum(["BCP","BBVA","Interbank","Banco de la Nación"]).nullable(),
  date:z.string().max(25).nullable(),time:z.string().max(16).nullable(),
  store:z.boolean(), duplicate:z.boolean().optional()
});
export function blockedReceipt(raw:string){
  return /\b(fallid[ao]|rechazad[ao]|anulad[ao]|pendiente|error|cancelad[ao]|programad[ao]|reversad[ao]|en proceso|no se pudo|no realizad[ao]|sin exito|saldo insuficiente|no exitos[ao]|no se realizo|no procesad[ao]|en espera)\b/.test(fold(raw).replace(/[^a-z0-9]+/g," "));
}
export function receiptMethod(raw:string){
  const text=fold(raw).replace(/[^a-z0-9]+/g," ");
  if(!/\b(operacion|transaccion|constancia|referencia|movimiento|nro op|n op|num op|secuencia|nro oper|n oper)\b/.test(text) ||blockedReceipt(raw))return null;
  const yape=/\b(yapeaste|yapeo exitoso|pago con yape|enviaste por yape|yape realizado)\b/.test(text);
  // Some bank receipts put Plin in the header and the sent amount in a separate block.
  // A wallet logo or the recipient bank alone is never a method.
  const plinLayout=/\bplin\b/.test(text)&&/\bimporte\b/.test(text)&&/\benviado\b/.test(text)&&
    /\bcuenta\b/.test(text)&&/\boperacion\b/.test(text)&&!/\b(yape|yapeaste|transferencia|deposito|solicitud|por enviar)\b/.test(text);
  const plin=plinLayout||/\b(plineaste|plin exitoso|pago con plin|enviaste por plin|plin realizado|plin enviado|plin exitosamente|envio exitoso por plin|enviaste un plin|plin enviado con exito|operacion plin exitosa)\b/.test(text);
  const deposit=/\b(deposito (?:en |a |por |en la |a la )?(?:cuenta|cta|efectivo|agente|ventanilla|exitoso|realizado|de dinero)|constancia de deposito|deposito de efectivo|depositaste)\b/.test(text);
  const transfer=/\b(transferencia (bancaria |interbancaria |a terceros |entre cuentas )?(exitosa|realizada|enviada)|constancia de transferencia|transferiste|transferencia (?:a terceros|interbancaria) operacion exitosa)\b/.test(text);
  if([yape,plin,deposit,transfer].filter(Boolean).length!==1)return null;
  if(yape)return "Yape";
  if(plin)return "Plin";
  if(/\b(yape|plin)\b/.test(text))return null;
  return deposit?"Depósito":"Transferencia";
}

// Only allowlisted, structured evidence leaves the reader. Never store the OCR transcript.
export function extractReceipt(raw:string) {
  const method=receiptMethod(raw);
  if(!method)return null;
  const s=fold(raw).replace(/[ \t]+/g," ").replace(/([^\w]|^)s\s*[⁄∕]/g,"$1s/");
  const amounts=new Set<number>();
  for(const m of s.matchAll(/(?:\bs\s*\/\.?|\bpen\b|\b(?:monto|importe) (?:en )?soles\b)\s*:?\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?|\d{1,9}(?:[.,]\d{2})?)(?!\d|[.,]\d)/g)){
    const prefix=s.slice(0,m.index).split("\n").at(-1)||"";
    if(/comision|saldo|impuesto|itf|costo de envio/.test(prefix))continue;
    if(/^\d{1,3}[.,]\d{3}$/.test(m[1]))continue;
    const amount=Number(m[1].replace(/[.,](?=\d{3}(?:[.,]|$))/g,"").replace(",","."));
    if(amount>0)amounts.add(Math.round(amount*100));
  }
  const ops=new Set([...s.matchAll(/\b(?:operacion|transaccion|referencia|secuencia|n(?:ro|um)?[°.º ]+op(?:er)?)\b[\s:.-]*(?:n(?:ro)?[°.º ]*)?([a-z0-9-]{6,32})\b/g)]
    .map(m=>m[1].toUpperCase()).filter(x=>/\d{4}/.test(x)));
  const banks=["BCP","BBVA","Interbank","Banco de la Nación"] as const;
  const found=banks.filter(bank=>s.includes(fold(bank)));
  const date=s.match(/\b(?:\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}|\d{1,2} (?:ene|feb|mar|abr|may|jun|jul|ago|set|sep|oct|nov|dic)[a-z]{0,7}\.? \d{4})\b/)?.[0]??null;
  const time=s.match(/\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?: *[ap]\.? *m\.?)?/)?.[0]??null;
  return {method,details:fieldsSchema.parse({
    amountCents:amounts.size===1?[...amounts][0]:null,operation:ops.size===1?[...ops][0]:null,
    bank:found.length===1?found[0]:null,date,time,store:/\boriginal[\s.]*j[\s.]*j[\s.]*s[\s.]*a[\s.]*c\b/.test(s)
  })};
}

// Both passes describe a single proof. Reject contradictory methods, status and fields.
export function compareScans(first:string,second:string){
  if(blockedReceipt(first)||blockedReceipt(second))return null;
  const a=extractReceipt(first), b=extractReceipt(second);
  if(!a&&!b)return null;
  if(a&&b&&a.method!==b.method)return null;
  const evidence=extractReceipt(first+"\n"+second);
  if(!evidence)return null;
  if(a&&b&&a.details.bank&&b.details.bank&&a.details.bank!==b.details.bank)evidence.details.bank=null;
  return evidence;
}
