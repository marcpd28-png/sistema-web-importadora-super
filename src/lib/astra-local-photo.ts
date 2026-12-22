import {execFile} from "node:child_process";
import sharp from "sharp";
import {words} from "./astra-policy";

export function photoSku(text:string){
  const clean=words(text);
  if(/\b(?:pago|yape\w*|plin\w*|operacion|transferencia|abono|voucher|comprobante|cuenta|banco|deposito|dni|ruc|tarjeta|pedido|boleta|factura|cci)\b/.test(clean))return;
  const matches=[...text.normalize("NFD").replace(/[\u0300-\u036f]/g,"").matchAll(/\b(?:CODIGO|COD)\s*[:.#-]?\s*([A-Z]{1,3}\d{3,6})(?![\w/-])/gi)];
  const codes=new Set(matches.map(m=>m[1].toUpperCase()));
  return codes.size===1 ? [...codes][0] : undefined;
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
