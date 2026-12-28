import {createHash} from "node:crypto";
import {words} from "./astra-policy";
import {matchesSheet,sheetField,sheetFor} from "./astra-reviewed-sheets";
import type {Turn} from "./whatsapp-draft";
import {plainCustomer,protectedInquiry} from "./astra-sales-context";
import type {ShopAssistantProductCard as Card} from "./shop-assistant-types";

export const questions={
  variant:"Veo versiones muy parecidas. ¿Qué modelo o versión figura en la etiqueta?",
  view:"¿Me envías una foto del modelo o del código que aparece en la etiqueta? Así puedo confirmar cuál es.",
  ...sheetField("question"),
  tablet:"¿Buscas una tablet infantil con Android como la de la foto? Dime tu presupuesto y te muestro opciones disponibles.",
  watch:"¿Buscas un reloj inteligente con llamadas como el de la foto? ¿Lo prefieres con pantalla redonda o cuadrada?",
  gimbal:"Veo un estabilizador Q09. No tengo confirmado ese modelo. ¿Te muestro alternativas para grabar con el celular?",
};
export type PhotoTopic=keyof typeof questions;

// Reviewed substitutes only. Recheck the live card before drafting and again at delivery.
export const alternativeCodes={...sheetField("code"),tablet:"O1135-PINK",watch:"N1445",gimbal:"N2321",variant:"",view:""};
export function alternativeText(topic:PhotoTopic,item:Card){
  if(!item.id || item.code!==alternativeCodes[topic] || item.artwork?.conflict ||
    !(item.stockUnits>0 && item.unitPriceValue>1) || /[\r\n]|https?:|www\./i.test(item.name))return;
  const name=words(item.name);
  const spec=words(item.technicalSpecs||"");
  if(topic==="tablet" && !/\bblackview link lite kids\b/.test(name))return;
  if(topic==="gimbal" && (!/\bgimbal\b/.test(name) || !/\bq625\b/.test(name)))return;
  if(topic==="watch" && (!/\bsmartwatch pro w13\b/.test(name) || !/\bllamadas desde el reloj\b/.test(spec)))return;
  const sheet=sheetFor(topic);
  if(sheet && (sheet.note==="exact" || !matchesSheet(topic,item)))return;
  const intro=sheet?.note || ({
    tablet:"No distingo el modelo exacto. Una opción infantil es",
    watch:"No distingo el modelo exacto. Una opción con llamadas es",
    gimbal:"No tengo confirmado el Q09 de la foto. Como alternativa tengo",
  } as Partial<Record<PhotoTopic,string>>)[topic];
  if(!intro)return;
  const title=item.name.replace(/^\([^)]+\)\s*/,"");
  const min=item.wholesaleMinQty;
  const bulk=min>=3 && min<=item.stockUnits && item.wholesalePrice &&
    Number(item.wholesalePriceValue)>1 && Number(item.wholesalePriceValue)<item.unitPriceValue
    ? " Desde "+min+" unidades, "+item.wholesalePrice+" c/u." : "";
  return intro+(sheet?" · ":" ")+title+" ("+item.code+") a "+item.unitPrice+" por unidad."+bulk+"\n¿Te preparo una unidad de este modelo?";
}

export function reaction(bytes:Buffer){
  // Built-in Messenger thumbs up, identical in the two reviewed messages.
  return createHash("sha256").update(bytes).digest("hex")==="0cf9cfb7c2a609bde478b7b026e01cbc2daddc50ef6456804a8263d9313487cc";
}

export function supportThread(turns:Turn[]){
  const now=turns[0]?.createdAt.getTime();
  return turns.slice(0,7).some(t=>now- +t.createdAt<=1800000 && t.status!=="deleted" && t.status!=="failed" &&
    /\b(?:no (?:me )?(?:carga|funciona|enciende|prende)|me llego mal|defectuoso|registre? el caso|registra el caso|reclamo|ya compre|ayer compre|compre un|problema con tu producto|devolucion|reembolso|ya pague|comprobante de pago)\b/.test(words(t.content)));
}

export function operationalPhoto(text:string){
  const q=words(text);
  if(/\b(?:yape\w*|plin\w*|comprobante|voucher|reclamo|reembolso|operacion|banco|interbancaria|bancaria|abono|deposito|pagaste|beneficiario|cci|pago realizado|pago exitoso|pago recibido)\b/.test(q))return true;
  // A generic payment label still excludes this image in protectedPhoto.
  if(/\bpago\b/.test(q) && /\btransferencia\b/.test(q))return true;
  // Charging cable sheets also advertise data transfer. Do not clear a second
  // occurrence or a transfer with any financial marker.
  const rest=/\b(?:cable|usb)\b/.test(q)
    ? q.replace(/\btransferencia de datos\b|\bcable transferencia \d+ super fast\b/g,"") : q;
  return /\btransferencia\b/.test(rest);
}

export function protectedPhoto(text:string,matchedSheet=false){
  // "Cuenta" in our storefront header is navigation, not a bank account.
  if(matchedSheet)text=text.replace(/(\btiendavirtualsuper\.com\b[\s\S]{0,100}\bInicio\b[\s\S]{0,20}\n)Cuenta(?=\s*\n[\s\S]{0,24}\bCategor[ií]as\b)/i,"$1");
  return /\b(?:yape\w*|plin\w*|transferencia|operacion|comprobante|voucher|deposito|banco|cuenta|cci|dni|pagaste|pago|reclamo|pedido|devolucion|boleta|factura|falla)\b/.test(words(text));
}

export function categoryHint(text:string):PhotoTopic|undefined{
  if(protectedPhoto(text))return;
  const q=words(text);
  const matches:PhotoTopic[]=[];
  if(/\btablets?\b/.test(q) && /\b(?:ninos?|ninas?|infantil|kids)\b/.test(q) &&
    /\bandroid\b/.test(q) && !/\b(?:funda|soporte|cargador|protector)\b/.test(q))matches.push("tablet");
  if(/\bllamadas\b/.test(q) && (/\b(?:smartwatch|reloj)\b/.test(q) ||
    (/\bahorrale horas\b/.test(q) && /\bsincroniza\w*/.test(q))))matches.push("watch");
  if(/\bq09\b/.test(q) && /\bgimball?\b/.test(q) && /\bestabilizador\b/.test(q))matches.push("gimbal");
  if(matches.length===1)return matches[0];
}

export function simplePhoto(turn:Turn){
  const raw=plainCustomer(turn);
  return !protectedInquiry(raw) && /^(?:precio|precio por favor|cuanto cuesta|cuanto esta|tienen stock|stock|disponible|lo tienen|informacion|info)?$/.test(words(raw));
}
