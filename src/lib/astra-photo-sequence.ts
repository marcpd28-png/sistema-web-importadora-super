import { selected as hasOption } from "./astra-options";
import type {Turn} from "./whatsapp-draft";
import {words,type AstraChannel,type Evidence,type Policy} from "./astra-policy";
import {alternativeText,questions,simplePhoto,supportThread,type PhotoTopic} from "./astra-photo-guide";
import {localPhotoDraft} from "./astra-media";
import {sheetField,sheetFor} from "./astra-reviewed-sheets";
import {currentOptions} from "./astra-catalog-retrieval";
import {validCustomer} from "./astra-conversation";
import {protectedInquiry} from "./astra-sales-context";

type Part={position:number;topic?:PhotoTopic};
export type PhotoSequence={count:number;selected?:number;parts:Part[];hints?:Part[]};
export const albumLimit=30;

export function positionOf(raw:string){
  const match=/^(?:(?:quiero|me interesa|precio de|cuanto cuesta) )?(?:el |la )?(?:(?:foto|imagen|opcion) )?(?:numero )?([1-9]\d?|primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa]|ultim[oa])(?: foto| imagen)?(?: por favor)?$/.exec(words(raw));
  if(!match || /[+%$@:/-]|\d[.,]\d/.test(raw))return;
  const ordinals=["primer","segund","tercer","cuart","quint"];
  return Number(match[1]) || (/^ultim/.test(match[1]) ? -1 : ordinals.findIndex(s=>match[1].startsWith(s))+1);
}
export function quotedPosition(text:string,count:number){
  const match=/^(.*?)(?:[, ]+(?:quiero |dame )?([1-9]\d{0,2}) (?:unidades?|piezas?))?$/.exec(text.trim().toLowerCase());
  if(!match || count<2 || count>3)return;
  const position=positionOf(match[1]);
  if(!position || position>count)return;
  return "opcion "+(position===-1?count:position)+(match[2]?" "+match[2]+" unidades":"");
}
export const photoPrices=(raw:string)=>/^(?:precio|precios|sus precios|precio de cada uno|precio de cada una|precios de todos|cuanto cuestan|cuanto estan|cuanto salen|cotizame|cotizame todos)(?: por favor| porfa)?$/.test(words(raw));
const labels:Partial<Record<PhotoTopic,string>>={...sheetField("label"),watch:"reloj",gimbal:"estabilizador",tablet:"tablet"};
export const albumPrompt=(count:number,hints:Part[]=[])=>{
  const names=hints.filter(h=>h.topic && Object.hasOwn(labels,h.topic)).slice(0,albumLimit)
    .map(h=>"foto "+h.position+" ("+labels[h.topic!]+")");
  while(names.join(", ").length>880)names.pop();
  return "Recibí "+count+" fotos. "+(names.length?"Distingo "+names.join(", ")+". ":"")+
    "¿Cuál cotizamos primero? Dime el número de foto, del 1 al "+count+".";
};
export const isAlbumPrompt=(s:string)=>s.length<=1000 &&
  /^Recibí (\d+) fotos\. (?:Distingo foto \d+ \([\p{L}\d ]{1,40}\)(?:, foto \d+ \([\p{L}\d ]{1,40}\)){0,29}\. )?¿Cuál cotizamos primero\? Dime el número de foto, del 1 al \1\.$/u.test(s);

export function photoSeries(turns:Turn[]){
  const latest=turns[0];
  if(!latest || !validCustomer(latest))return;
  let start=0,selected:number|undefined;
  if(!latest.media){
    const prompt=turns[1];
    selected=positionOf(latest.content);
    if(prompt?.media && prompt.direction==="INBOUND" && +latest.createdAt- +prompt.createdAt<120000 &&
       (photoPrices(latest.content) || (selected && !/^\d+$/.test(latest.content.trim())))){
      start=1;
    }else{
    if(!selected || !prompt?.astraReply || !isAlbumPrompt(prompt.content) ||
      prompt.direction!=="OUTBOUND" || ["failed","deleted"].includes(prompt.status||"") ||
      +latest.createdAt- +prompt.createdAt>900000)return;
    start=2;
    }
  }
  const newest=turns[start];
  if(!newest?.media)return;
  const items:Turn[]=[];
  for(const t of turns.slice(start)){
    if(t.direction!=="INBOUND" || +newest.createdAt- +t.createdAt>=120000)break;
    if(!t.media) {
      if(protectedInquiry(t.content) || (!simplePhoto(t) && !photoPrices(t.content) && !/^Mensaje de WhatsApp · unsupported$/i.test(t.content)))return;
      break;
    }
    if(!validCustomer(t) || !simplePhoto(t))return;
    const ids=t.media.kind==="multiple"?t.media.images:t.media.kind==="image"?[t.media.id]:undefined;
    if(!ids?.length || ids.some(id=>!id) || new Set(ids).size!==ids.length)return;
    items.unshift(...ids.map(id=>({...t,media:{kind:"image" as const,id}})));
    if(items.length>albumLimit)return;
  }
  if(items.length<2 || (start===2 && !turns[1].content.startsWith("Recibí "+items.length+" fotos.")))return;
  if(selected===-1)selected=items.length;
  if(selected && selected>items.length)return;
  return {items,selected};
}

export async function renderSequence(ev:Evidence,policy:Policy,load=currentOptions){
  const plan=ev.sequence;
  if(!plan || !policy.images || plan.count<2 || plan.count>albumLimit || plan.parts.length!==ev.products.length)return;
  const guidance=plan.hints?.find(h=>h.position===plan.selected)?.topic;
  if(!plan.parts.length && plan.selected && guidance && Object.hasOwn(questions,guidance))
    return "Foto "+plan.selected+" · "+questions[guidance];
  if(!plan.parts.length)return plan.selected
    ? hasOption(policy,"crop") ? "No pude confirmar el modelo de la foto "+plan.selected+". ¿Me escribes la marca y el modelo de la etiqueta?" : "No pude confirmar el modelo de la foto "+plan.selected+". ¿Puedes enviar un acercamiento del código o la caja?"
    : albumPrompt(plan.count,plan.hints);
  if(plan.selected ? plan.parts.length!==1 : plan.parts.length!==plan.count || plan.count>(hasOption(policy,"album")?2:3))return;
  const cards=await load(ev.products);
  if(cards.length!==plan.parts.length || new Set(cards.map(c=>c.code)).size!==cards.length)return;
  const lines:string[]=[];
  for(const [i,part] of plan.parts.entries()){
    const c=cards[i];
    if(part.position!==(plan.selected??i+1) || c.id!==ev.products[i].id || c.code!==ev.products[i].code ||
      !(c.stockUnits>0 && c.unitPriceValue>1) || c.artwork?.conflict || /[\r\n]|https?:|www\./i.test(c.name))return;
    const name=c.name.replace(/^\([^)]+\)\s*/,"").trim();
    if(part.topic && (!policy.interpretNames || policy.training?.behavior?.alternatives==="ask" || !Object.hasOwn(questions,part.topic) || !alternativeText(part.topic,c)))return;
    const label=sheetFor(part.topic||"")?.note || (part.topic==="gimbal"?"Alternativa al Q09":part.topic?"Alternativa, modelo por confirmar":"Ficha del catálogo");
    const min=c.wholesaleMinQty;
    const bulk=min>=3 && c.stockUnits>=min && c.wholesalePrice && Number(c.wholesalePriceValue)>1 &&
      Number(c.wholesalePriceValue)<c.unitPriceValue ? " Desde "+min+", "+c.wholesalePrice+" c/u." : "";
    lines.push("Foto "+part.position+" · "+label+" · "+name+" ("+c.code+") · "+c.unitPrice+" por unidad."+bulk);
  }
  lines.push(plan.selected?"¿Te preparo una unidad de este modelo?":"¿Cuál prefieres? Dime el número de foto y cuántas unidades necesitas.");
  return lines.join("\n");
}

export async function sequenceDraft(channel:AstraChannel,conversationId:string,turns:Turn[],policy:Policy,
  identify=localPhotoDraft,load=currentOptions){
  if(!policy.enabled || !policy.images || !policy.history)return;
  const review={status:422 as const,error:"Revisar las fotos antes de cotizar."};
  const series=photoSeries(turns);
  if(!series){
    if((turns[0]?.media?.kind==="image" && turns[1]?.media?.kind==="image" &&
      turns[1].direction==="INBOUND" && +turns[0].createdAt- +turns[1].createdAt<120000 &&
      (supportThread(turns)||turns.slice(0,34).filter(t=>t.media?.kind==="image").length>albumLimit)) ||
      (turns[1]?.astraReply && isAlbumPrompt(turns[1].content) && positionOf(turns[0].content)))return review;
    return;
  }
  const {items,selected}=series;
  if(channel==="WEB" && items.some(t=>t.media?.id!==t.id || !/^shop:photo-[a-f0-9]{64}:0$/.test(t.id)))return review;
  if(supportThread(turns) || [turns[0],...items].some(t=>policy.rules.some(r=>(" "+words(t.content)+" ").includes(" "+words(r.phrase)+" "))))return review;
  const plan:PhotoSequence={count:items.length,selected,parts:[]};
  const evidence:Evidence={medium:"image",sequence:plan,history:items.length,products:[],reason:"Fotos consecutivas en orden de recepción",writer:"Catálogo local"};
  // Keep the original position even when a download is slow or a photo is unreadable.
  const positions=selected?[selected]:items.map((_,i)=>i+1);
  const started=Date.now();
  const hints:Part[]=[];
  for(let i=0;i<positions.length;i+=2){
    if(Date.now()-started>65000)break;
    const pair=positions.slice(i,i+2);
    const results=await Promise.all(pair.map(position=>identify(channel,conversationId,[items[position-1]],policy)));
    for(const [j,result] of results.entries()){
      const position=pair[j];
      if(result && result.status!==200)return review;
      const ev:Evidence|undefined=result?.evidence;
      if(ev?.photoGuide)hints.push({position,topic:ev.photoGuide.topic});
      if(ev?.mediaQuote?.code==="N1368")hints.push({position,topic:"speaker"});
      if(ev?.mediaQuote?.code==="O970")hints.push({position,topic:"blackview"});
      if(!ev || ev.products.length!==1 || !(ev.photoGuide || ev.mediaQuote) ||
         evidence.products.some(p=>p.code===ev.products[0].code))continue;
      plan.parts.push({position,topic:ev.photoGuide?.topic});
      evidence.products.push(ev.products[0]);
    }
  }
  if(plan.parts.length!==positions.length || positions.length>(hasOption(policy,"album")?2:3)){
    plan.parts=[];evidence.products=[];plan.hints=hints;
  }
  const text=await renderSequence(evidence,policy,load);
  if(!text || text.length>1000)return review;
  return {status:200 as const,text,evidence};
}
