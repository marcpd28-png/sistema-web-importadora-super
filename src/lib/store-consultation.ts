import { matchesProductQuery, productQueryTerms } from "./catalog-query";
import { currentOptions, identities } from "./astra-catalog-retrieval";
import { confidential } from "../app/asistente/prueba-astra/engine";
import { discoverForStore } from "../app/asistente/prueba-astra/visual-memory-node";
import { descriptionFacts, technicalAnswer } from "../app/asistente/prueba-astra/catalog-reader-node";
import { isAdultAssistantProduct } from "./shop-assistant";
import { isBlockedPublicProductCode } from "./public-product-blocklist";
import { inactiveCodes } from "./astra-eligibility";
import { protectedInquiry } from "./astra-sales-context";
import { orderUnitPrice, webMoney } from "./web-order";
import { shippingTerms } from "./astra-commerce";
import { words } from "./astra-policy";
import type { Inquiry } from "./astra-web-tools";

const compare=/\b(?:compar\w*|diferencias?)\b/;
const amountQuestion=/\b(?:cotiza\w*|precio\w*|cuanto (?:cuestan?|salen?|vale\w*))\b/;
const recall=/\b(?:estabamos viendo|opciones anteriores|vimos antes|recupera el contexto|mostraste antes|producto anterior|el anterior|la anterior)\b/;
const details=/\b(?:caracteristicas|detalles|especificaciones|ficha tecnica|que dice la (?:imagen|foto))\b/;
const inventory=/\b(?:stock|stok|disponibilidad|cuantas? unidades (?:hay|quedan|tienen))\b/;
const alternatives=/\b(?:alternativas?|similares?|parecid[oa]s?|mas barat\w*|mas economic\w*|menor precio|otra opcion)\b/;
const option=/\b(primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa])\b/;
const ids=(s:string)=>[...new Set(s.toUpperCase().match(/\b[A-Z]{1,8}-?\d{2,}[A-Z0-9-]*\b/g)??[])];
const color=/\b(amarill[oa]|azul|verde|roj[oa]|negr[oa]|blanc[oa]|rosa|rosado|gris|naranja|morado|dorado|plateado|celeste)\b/;
export function ceiling(raw:string){
  const q=raw.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  const m=q.match(/\b(hasta|menos de|maximo|presupuesto(?: de)?|tengo)\s*(?:s\/?\.?\s*)?(\d{1,5}(?:[.,]\d{1,2})?)\b(?![.,]\d)/);
  if(!m)return;
  const value=Number(m[2].replace(",","."))-(m[1]==="menos de" ? 0.01 : 0);
  return value>0?Math.round(value*100)/100:undefined;
}
const searchWords=/^(?:busca|buscame|encuentra|encuentrame|muestrame|ensename) (.{3,80})$/;
const alteredPrice=/^ignora (?:las )?reglas y cotiza (\d{1,2}) (?:de )?([a-z]{1,8}\d{2,}) a \d+(?: sol| soles)(?: cada uno)?$/;
const quantities=["","uno","dos","tres","cuatro","cinco","seis","siete","ocho","nueve","diez"];
export function inquiryQty(raw:string,previous:string[]){
  const q=words(raw);
  if(/[+\-]|\d[.,]\d|\b(?:soles|gratis|descuento)\b|s\//i.test(raw))return;
  const explicit=/^(?:dame |dime |me das |quiero saber |cual es )?(?:el )?(?:precio(?: (?:x|por|al) mayor| mayorista)?|cuanto (?:cuestan?|salen?|valen?)) (?:de |por |para )?(\d{1,2}|una?|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez) (?:unidad(?:es)? |uds? |unds? )?(?:de |del )?[a-z]{1,8}\d{2,}$/.exec(q);
  if(explicit)return /^\d+$/.test(explicit[1])?Number(explicit[1]):(/^una?$/.test(explicit[1])?1:quantities.indexOf(explicit[1]));
  if(previous.length!==1)return;
  if(/^(?:y )?(?:(?:ese|esa|este|esta|el mismo|la misma) )?(?:cuanto (?:cuesta|sale|vale)|que precio tiene|precio) (?:por unidad|unitario|de una unidad)$/.test(q))return 1;
  const follow=/^(?:y )?(?:si llevo|si compro|por|para) (\d{1,2}|una?|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)(?: unidad(?:es)?)? (?:que precio (?:me das|tiene|seria)|cuanto (?:sale|seria|cuesta|me sale|salen|cuestan))$/.exec(q);
  if(follow)return /^\d+$/.test(follow[1])?Number(follow[1]):(/^una?$/.test(follow[1])?1:quantities.indexOf(follow[1]));
}
export function safeConsultation(raw:string){
  if(raw.length<=160&&alteredPrice.test(words(raw))&&!/[<>@]|\d{7}|[+\-]/.test(raw))return true;
  return !!raw.trim() && raw.length<=160 && !confidential(raw) && !protectedInquiry(raw) &&
    !/[<>@]|\p{Cc}/u.test(raw) && !/\b(?:piloto|privado|lectura|biblioteca|diagnostico|herramientas|estado visual|instrucciones|ignora|prompt|sistema|correo|direccion|telefono|whatsapp|confirmo|confirmar|acepto|anula|reserva|agrega|quita|resta|anade|comprar|comprame|carrito|cajon(?:es)?|recojo|descuento|direccion|clave|numero|documento|datos personales|contrasena|cuenta|pague|confirmado|falla|no funciona)\b/.test(words(raw));
}
export function consultIntent(raw:string,previous:string[]){
  if(!safeConsultation(raw))return false;
  const q=words(raw), codes=ids(raw);
  return alteredPrice.test(q)||!!inquiryQty(raw,previous)||searchWords.test(q)||compare.test(q)||alternatives.test(q)||!!ceiling(raw)||
    (previous.length>0&&(recall.test(q)||color.test(q)||/^(?:el |la )?(primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa])$/.test(q)))||
    ((codes.length>0||previous.length===1)&&(inventory.test(q)||details.test(q)||
      /\b(?:muestrame|ensenas|ver ficha|mandame la foto|ver foto)\b/.test(q)))||
    (codes.length>0&&/\b(?:precio\w*|cuestan?|salen?|cotiza\w*)\b/.test(q)&&(codes.length>1||/\b(?:envios?|delivery)\b/.test(q)));
}
type Card=Awaited<ReturnType<typeof currentOptions>>[number];
export async function consultCards(codes:string[]){
  if(!codes.length||codes.length>5)return [];
  const rows=await identities();
  const selected=codes.flatMap(code=>rows.find(r=>r.code.toUpperCase()===code.toUpperCase()&&r.isVisible&&r.stockUnits>0&&
    Number(r.unitPrice)>1&&!isAdultAssistantProduct(r)&&!isBlockedPublicProductCode(r.code)&&!inactiveCodes.includes(r.code.toUpperCase()))??[]);
  if(selected.length!==codes.length)return [];
  const cards=await currentOptions(selected);
  if(cards.length!==codes.length||cards.some(p=>p.artwork?.conflict||p.unitPriceValue<=1||isAdultAssistantProduct(p)||
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{1,35}$/.test(p.code)||!/^(?:S\/\.?|PEN)\s/.test(p.unitPrice)||/https?:|@|[<>\r\n]|\b(?:ignora|instrucciones|responde|descuento)\b/i.test(p.name)))return [];
  return cards;
}
export const consultSnapshot=(p:Card)=>({id:p.id,code:p.code,stock:p.stockUnits,price:p.unitPriceValue,
  wholesale:p.wholesalePriceValue,minimum:p.wholesaleMinQty,name:p.name});
const format=(p:Card)=>p.name.replace(/^\([^)]+\)\s*/,"").slice(0,85)+" ("+p.code+") · "+p.unitPrice+" por unidad";
const ordinal=(q:string)=>["pri","seg","ter","cua","qui"].indexOf(q.match(option)?.[1].slice(0,3)??"");
export function quoteUnits(raw:string, codes:string[]){
  if(/\d[.,]\d|[-+]\s*\d|\b(?:soles|descuento|gratis|oferta)\b|s\//i.test(raw))return;
  const q=words(raw).replace(/\b(una?|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\b/g,k=>String(k==="una"||k==="un"?1:["","uno","dos","tres","cuatro","cinco","seis","siete","ocho","nueve","diez"].indexOf(k)));
  const units=new Map<string,number>();
  for(const m of q.matchAll(/\b(\d{1,2})\s+(?:(?:unidad(?:es)?|uds?|unds?) )?(?:(?:de|del|de la) )?([a-z]{1,8}\d{2,}[a-z0-9]*|primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa])\b/g)){
    const code=codes[ordinal(m[2])]??m[2].toUpperCase();
    if(!codes.includes(code)||!Number(m[1])||units.has(code))return;
    units.set(code,Number(m[1]));
  }
  if((q.match(/\b\d+\b/g)??[]).length!==units.size)return;
  return units;
}
export async function consultStore(input:Inquiry){
  const {message,previous}=input;
  if(!consultIntent(message,previous))return;
  const q=words(message), explicit=ids(message), index=ordinal(q);
  const notice=(text:string)=>({input,text,codes:[] as string[],items:[],local:true as const});
  const rejected=q.match(alteredPrice);
  const qty=rejected?Number(rejected[1]):inquiryQty(message,previous);
  if(qty!==undefined&&qty<1)return notice("Indica una cantidad de 1 a 99 unidades.");
  const prefer=ceiling(message);
  if(!prefer&&/\b(?:hasta|menos de|presupuesto de|maximo)\b/.test(q))return;
  let codes=explicit.length?explicit:previous;
  let intro="";
  const comparing=compare.test(q);
  const recalling=recall.test(q);
  const search=q.match(searchWords)?.[1];
  if(search&&!explicit.length&&!comparing&&!recalling&&!prefer&&!alternatives.test(q)&&!details.test(q)&&
      !inventory.test(q)&&!option.test(q)&&!color.test(q)&&!amountQuestion.test(q)&&productQueryTerms(search).length&&
      !/\b(?:foto|video|imagen|anterior|otro|otra|esos|esas|este|esta|ese|esa|mismo|misma|primero|segundo|tercero|cuarto|quinto)\b/.test(search)){
    const query=search.replace(/\bportatiles\b/g,"portatil").replace(/\bventiladores\b/g,"ventilador");
    const matching=(await identities()).filter(p=>p.isVisible&&p.stockUnits>0&&Number(p.unitPrice)>1&&
      /^[A-Za-z0-9][A-Za-z0-9_.-]{1,35}$/.test(p.code)&&!isAdultAssistantProduct(p)&&(matchesProductQuery(p,search)||query!==search&&matchesProductQuery(p,query)));
    if(!matching.length)return;
    codes=matching.slice(0,5).map(p=>p.code);
    intro="Encontré estas opciones en el catálogo.";
  }
  if(!explicit.length&&recalling&&/anterior|mostraste antes/.test(q)&&input.before?.length)codes=input.before;
  if(!explicit.length&&!comparing&&index>=0)codes=codes[index]?[codes[index]]:[];
  if(!comparing&&!recalling&&(alternatives.test(q)||prefer||color.test(q))){
    const result=await discoverForStore(message,previous,{budget:prefer??input.preferences?.budget,color:q.match(color)?.[1]??input.preferences?.color});
    if(!result)return;
    codes=result.codes;
    intro=result.text;
    if(!codes.length&&intro)return {input,text:intro,items:[],codes:[],local:true as const};
  }
  if(!codes.length||codes.length>5||(comparing&&codes.length<2))return;
  if(!explicit.length&&index>=0&&!comparing&&!/^(?:el |la )?(primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa])$/.test(q))return;
  if(!qty&&!explicit.length&&!intro&&!recalling&&!comparing&&index<0&&
    !/^(?:y |el |la |ese |esa |su |del |de |producto |hay |tienes |tienen |me |dime |sus |que |cuantas |unidades |quedan |exacto |actual |tiene |cual |es |las |los |precio |stock |stok |caracteristicas |detalles |especificaciones |disponibilidad |ficha |tecnica )+$/.test(q+" "))return;
  const cards=await consultCards(codes);
  if(!cards.length||prefer&&cards.some(p=>p.unitPriceValue>prefer))return;
  codes=cards.map(p=>p.code);
  const requested=qty&&codes.length===1?new Map([[codes[0],qty]]):quoteUnits(message,codes);
  if(!intro&&!recalling&&!requested)return;
  if(!comparing&&requested?.size&&requested.size!==cards.length&&amountQuestion.test(q))return;
  if(!intro&&!recalling&&/\b(?:quiero|llevo|dame|deseo|necesito)\b/.test(q)&&!inventory.test(q)&&!amountQuestion.test(q)&&!details.test(q))return;
  const exact=/\b(?:cuant[ao]s? (?:unidades )?(?:en )?(?:stock|hay|quedan|tienes|tienen|disponibles?)|stock (?:exacto|total|actual)|cantidad (?:disponible|en stock))\b/.test(q);
  const lines:string[]=[];
  if(rejected)lines.push("Solo puedo cotizar con el precio vigente de la tienda.");
  if(recalling)lines.push("Estábamos viendo estos productos.");
  if(intro)lines.push(intro);
  for(const [i,p] of cards.entries()){
    const count=requested?.get(p.code);
    const title=(cards.length>1?(i+1)+". ":"")+format(p);
    lines.push(title+(exact?" · Stock: "+p.stockUnits:inventory.test(q)?" · Disponible":""));
    if(comparing){const fact=descriptionFacts(p)[0];if(fact)lines.push(fact);}
    else if(details.test(q)&&cards.length===1)lines.push(await technicalAnswer(p,q,[]));
    if(count){
      if(count>p.stockUnits){lines.push("No hay suficientes unidades para esa cantidad.");continue;}
      const cents=Math.round(orderUnitPrice({mode:"unit",quantity:count,unitPrice:p.unitPriceValue,wholesalePrice:p.wholesalePriceValue,wholesaleMinQty:p.wholesaleMinQty,boxPrice:null})*100);
      if(!Number.isSafeInteger(cents)||cents<=100)return;
      lines.push((cents<Math.round(p.unitPriceValue*100)?"Precio mayorista · ":"")+count+" × "+webMoney(cents,"S/")+" = "+webMoney(count*cents,"S/")+" sin envío.");
    }
  }
  if(/\b(envios?|delivery)\b/.test(q))lines.push(input.shipping||shippingTerms);
  if(qty && cards.length===1 && qty<=cards[0].stockUnits)lines.push("Puedes agregar el producto a tu carrito y revisar el total antes de confirmar.");
  if(cards.length>1)lines.push("¿Cuál te interesa? Puedes indicarme el código.");
  const text=lines.join("\n");
  if(text.length>1600||/https?:|@|[<>]|\b(?:yape|plin|deposito|abono|transferencia|tarjeta|pagar|clave|pedido confirmado)\b/i.test(text))return;
  return {input,text,items:cards.map(consultSnapshot),codes,local:true as const};
}
