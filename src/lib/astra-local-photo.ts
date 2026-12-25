import {execFile} from "node:child_process";
import sharp from "sharp";
import {words} from "./astra-policy";

const skuPattern = /(?:[A-Z]{1,6}\d{2,6}[A-Z]?|\d{4,6})(?:-[A-Z0-9]{1,12}){0,2}/;
const wholeSku = new RegExp("^"+skuPattern.source+"$");
const labelledSku = new RegExp("\\b(?:CODIGO|COD)\\s*[:.#-]?\\s*("+skuPattern.source+")(?![\\w/-])","gi");
export function validPhotoSku(code:string) {
  return wholeSku.test(code);
}

export function photoSku(text:string){
  const clean=words(text);
  if(/\b(?:pago|yape\w*|plin\w*|operacion|transferencia|abono|voucher|comprobante|cuenta|banco|deposito|dni|ruc|tarjeta|pedido|boleta|factura|cci)\b/.test(clean))return;
  const matches=[...text.normalize("NFD").replace(/[\u0300-\u036f]/g,"").matchAll(labelledSku)];
  const codes=new Set(matches.map(m=>m[1].toUpperCase()));
  if (codes.size!==1) return;
  const [code]=codes;
  // The extended formats also occur on bank receipts and model labels.
  // Require printed product text as well as the downstream name cross-check.
  if (!/^[A-Z]{1,3}\d{3,6}$/.test(code) &&
      clean.split(" ").filter(t=>/^[a-z]{4,}$/.test(t) && t!=="codigo").length<2) return;
  return code;
}

export function corroboratedName(name:string, text:string){
  const terms=words(name).split(" ").filter(s=>/^[a-z]{4,}$/.test(s) && !/^(para|tipo|super|marca|modelo|color|original|incluye|producto|blanco|negro)$/.test(s));
  const seen=new Set(words(text).split(" "));
  return new Set(terms.filter(t=>seen.has(t))).size>=2;
}

export function photoQuestion(text:string){
  const clean=words(text);
  if(/\b(?:pago|yape\w*|plin\w*|operacion|transferencia|abono|voucher|comprobante|cuenta|banco|deposito|dni|ruc|tarjeta|pedido|boleta|factura|cci|reclamo|garantia|devolucion|falla|cancelar|asesor\w*)\b/.test(clean))return;
  const families=[
    [/\btablets?\b/,"¿Buscas la tablet de la foto o un accesorio para ella? Dime el modelo o las pulgadas."],
    [/\b(?:tv|televisor|televisores)\b/,"¿Qué producto de la captura relacionado con TV te interesa? Puedes señalarlo o mandarme un recorte."],
    [/\bparlantes?\b/,"¿Qué modelo de parlante te interesa? Puedes enviarme un recorte donde se vea el modelo."],
    [/\bventiladores?\b/,"¿Buscas un ventilador de techo, de pared o de pie?"],
    [/\b(?:proyector|proyectores)\b/,"¿Qué modelo de proyector buscas? Si no lo tienes, dime dónde lo vas a usar."],
  ] as const;
  const found=families.filter(([pattern])=>pattern.test(clean));
  return found.length===1 ? found[0][1] : undefined;
}

export async function readProductLabel(bytes:Buffer){
  const image=await sharp(bytes,{limitInputPixels:24_000_000}).rotate().resize({width:1400,height:2000,fit:"inside"})
    .greyscale().normalize().png().toBuffer();
  const text=await new Promise<string>((resolve,reject)=>{
    const child=execFile("tesseract",["stdin","stdout","-l","spa","--psm","11"],
      {timeout:10000,maxBuffer:32768,env:{...process.env,OMP_THREAD_LIMIT:"1"}},
      (error,out)=>error?reject(error):resolve(out));
    child.stdin?.on("error",reject);
    child.stdin?.end(image);
  });
  const code=photoSku(text);
  return {code,text};
}
