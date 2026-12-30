import { z } from "zod";
import { words, type Policy } from "./astra-policy";
import { commercialWindowMs } from "./astra-sales-context";
import { unitReply } from "./astra-quantity-context";
import { briefText, deliveryDestination } from "./astra-brief-offer";
import { priceForQuantity } from "./astra-question";
import type { Turn } from "./whatsapp-draft";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";

const codes = z.array(z.string().min(1).max(64)).max(5);
const schema=z.object({
  options:codes.min(1), visible:codes, rejected:codes, selected:z.string().optional(),
  quantity:z.number().int().min(1).max(999).optional(), budget:z.number().positive().optional(),
  color:z.string().max(16).optional(), destination:z.string().max(40).optional(), pickup:z.boolean().optional(),
  ids:z.array(z.string()).max(5).optional(),
});
export type Commercial=z.infer<typeof schema>;
export function readCommercial(value:unknown){return schema.safeParse(value).data;}
export function startCommercial(options:string[],ids?:string[]):Commercial|undefined{
  if(!options.length||options.length>5||new Set(options).size!==options.length)return;
  return {options,visible:options,rejected:[],...(options.length===1?{selected:options[0]}:{}),...(ids?{ids}:{})};
}

function intent(raw:string){
  if(raw.length>64||/[+@<>%\-]|\d[.,/]\d/.test(raw))return;
  const q=words(raw);
  if (/^(?:y )?(?:el precio|precio|cuanto cuesta|cuanto sale|mi cotizacion anterior|que habia elegido)$/.test(q)) return {q};
  const budget=/^(?:mi )?(?:hasta|maximo|máximo|presupuesto(?: es| de)?|tengo)\s*(?:s\/\.?\s*)?([1-9]\d{0,4})(?: soles)?$/i.exec(raw.trim());
  if(budget)return {budget:Number(budget[1])*100};
  const shade=/^(?:(?:lo |la )?(?:quiero|prefiero|mejor) )?(?:en |de color |color )?(azul|roj[oa]|negr[oa]|blanc[oa]|verde|gris|rosad[oa]|rosa|celeste|morad[oa]|amarill[oa])$/.exec(q);
  if(shade)return {shade:shade[1]};
  const city=deliveryDestination(q.replace(/^(?:(?:con )?(?:envio|delivery) )?(?:a |para )?/,""));
  if(city)return {city};
  const choice=/^(?:(descarta|descartar|no quiero|elimina|prefiero|quiero) )?(?:el |la )?(?:opcion |modelo )?([1-5]|primer[oa]|segund[oa]|tercer[oa]|cuart[oa]|quint[oa])$/.exec(q);
  const qty=unitReply(raw.replace(/^(?:mejor |ahora |cambia a )/i,""));
  if(choice||qty)return {choice,qty};
  if(/^(?:sin (?:limite|presupuesto|tope)|cualquier color|volver a ver todos|las otras opciones|descarta ese|no quiero ese|que elegi|que modelo elegi|resume mi cotizacion|mi cotizacion|cuanto era el total|cuanto seria en total|(?:mejor )?(?:recojo|retiro)(?: en tienda)?)$/.test(q))return {q};
}
export const commercialIntent=(raw:string)=>!!intent(raw);

// Only resolve a code from the most recent trusted offer. A leading zero is
// interchangeable with O only when no literal SKU or external code competes.
export function pendingCode(turns:Turn[],history:number) {
  const [buyer,offer]=turns;
  if(!history || !offer?.astraReply || offer.direction!=="OUTBOUND" ||
     !["sent","accepted","delivered","read"].includes(offer.status??"") ||
     +buyer.createdAt < +offer.createdAt || +buyer.createdAt- +offer.createdAt>=commercialWindowMs ||
     buyer.media || buyer.productContextCode || buyer.unverifiedAttachment || offer.unverifiedAttachment)return;
  const input=buyer.content.trim().toUpperCase();
  if(!/^(?:0\d{3,5}|[A-Z]{1,5}\d{2,6}(?:[._-][A-Z0-9]+)*)$/.test(input))return;
  const prompt=/^¿Qué modelo deseas consultar entre ([-\w().]+(?:, [-\w().]+){1,2})\?$/.exec(offer.content);
  const memory=offer.commercial ?? (prompt ? startCommercial(prompt[1].split(", ")) : undefined);
  if(!memory)return;
  const matches=memory.visible.filter(c=>c.toUpperCase()===input ||
    (input.startsWith("0") && c.toUpperCase()==="O"+input.slice(1)));
  if(matches.length!==1 || memory.rejected.includes(matches[0]))return;
  return {memory,code:matches[0],input};
}

// Bridge only recognized service exchanges inside the same verified thread.
export function recallCommercial(turns:Turn[],history:number){
  const [buyer]=turns;
  if(!buyer||buyer.media||buyer.unverifiedAttachment||buyer.productContextCode||!intent(buyer.content))return;
  let question=false;
  for(const t of turns.slice(1,history+1)){
    const age=+buyer.createdAt- +t.createdAt;
    if(age<0||age>=commercialWindowMs||t.media||t.unverifiedAttachment||t.status==="failed"||t.status==="deleted")return;
    if(question){
      if(t.direction!=="INBOUND"||t.senderType!=="CUSTOMER"||t.productContextCode||
         !/^(?:hola|buenos dias|buenas tardes|buenas noches|gracias|horario|horarios|que horario tienen|donde estan|direccion|hacen envios|muchas gracias)$/.test(words(t.content)))return;
      question=false;
      continue;
    }
    if(!t.astraReply||t.direction!=="OUTBOUND"||!["sent","read","accepted","delivered"].includes(t.status??""))return;
    if(t.commercial)return t.commercial;
    if(t.outgoingPhoto&&!t.content.includes("S/"))continue;
    if(!/^(?:hola|soy superbot|aqui estoy|atendemos|nuestro horario|estamos en|nos ubicamos|si hacemos envios|de nada|con gusto)\b/.test(words(t.content)))return;
    question=true;
  }
}

const color=(s:string)=>s.replace(/^(roj|negr|blanc|morad|amarill)a$/,"$1o").replace(/^rosad[oa]$/,"rosa");
function fits(c:Card,m:Commercial){
  if(m.rejected.includes(c.code))return false;
  if(m.color&&!words(c.name+" "+c.code).split(" ").some(w=>color(w)===color(m.color!)))return false;
  return !m.budget||priceForQuantity(c,m.quantity??1).cents<=m.budget;
}
export function advanceCommercial(previous:Commercial,raw:string,cards:Card[]){
  const action=intent(raw);
  if(!action)return;
  const m={...previous};
  const {city,shade,budget,choice,qty,q}=action;
  if(budget)m.budget=budget;
  else if(shade){m.color=shade;delete m.selected;}
  else if(city){m.destination=city;delete m.pickup;}
  else if(q&&/recojo|retiro/.test(q)){m.pickup=true;delete m.destination;}
  else if(q==="cualquier color"){delete m.color;delete m.selected;}
  else if(q?.startsWith("sin "))delete m.budget;
  else if(q==="volver a ver todos"){m.rejected=[];delete m.selected;}
  else if(q==="las otras opciones"||q==="descarta ese"||q==="no quiero ese"){
    if(m.selected)m.rejected=[...new Set([...m.rejected,m.selected])];
    delete m.selected;
  }else if(qty&&(!choice||m.selected||/^quiero /.test(words(raw))))m.quantity=qty;
  else if(choice){
    const index=Number(choice[2])||["pri","seg","ter","cua","qui"].indexOf(choice[2].slice(0,3))+1;
    const chosen=m.visible[index-1];
    if(!chosen)return {...m,visible:[]};
    if(/^(descarta|no quiero|elimina)/.test(choice[1]??"")){
      m.rejected=[...new Set([...m.rejected,chosen])];
      if(m.selected===chosen)delete m.selected;
    }else m.selected=chosen;
  }
  m.visible=cards.filter(c=>fits(c,m)&&(!m.selected||c.code===m.selected)).map(c=>c.code);
  if(m.visible.length===1)m.selected=m.visible[0];
  return m;
}
export function commercialText(m:Commercial,cards:Card[],policy:Policy){
  if(!policy.history||!policy.interpretNames||cards.length!==m.visible.length||
     cards.some((c,i)=>c.code!==m.visible[i]||!fits(c,m)||c.artwork?.conflict))return;
  const note=[m.color,m.budget&&"hasta S/ "+m.budget/100+" en productos",
    m.quantity&&m.quantity+(m.quantity===1?" unidad":" unidades"),
    m.destination&&"envío a "+m.destination+" por cotizar",m.pickup&&"recojo en tienda"].filter(Boolean).join(" · ");
  if(!cards.length)return "Ninguna de las opciones elegidas cumple esos requisitos."+(note?"\n"+note:"")+"\n¿Quieres cambiar algún requisito o ver otros modelos?";
  if(cards.length===1&&m.quantity){
    const result=briefText({query:cards[0].code,quantity:m.quantity,destination:m.destination,
      fulfillment:m.pickup?"pickup":m.destination?"shipping":undefined},cards,policy);
    return result&&(m.budget?"Presupuesto para productos S/ "+m.budget/100+".\n":"")+result;
  }
  return [...(note?[note]:[]),...cards.map((c,i)=>(cards.length>1?(i+1)+". ":"")+c.name+" ("+c.code+") · "+c.unitPrice+" por unidad."),
    cards.length===1?"¿Cuántas unidades deseas?":"¿Cuál prefieres? Responde con el número de opción."].join("\n");
}
