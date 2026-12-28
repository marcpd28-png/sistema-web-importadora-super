import { isGreeting, normalizeRequest, priceRequest, protectedInquiry } from "./astra-sales-context";
import { companionShopping } from "./astra-catalog-context";
import { deliveryDestination, provinceQuestion } from "./astra-brief-offer";
import { cartCategory, planCart, type Answer, type Cart } from "./astra-chat-cart";
import type { Prisma } from "@prisma/client";
import type { Policy } from "./astra-policy";
import { isIceDispenser, iceDispenserQuestion } from "./web-photo-price";

export function shortPriceQuestion(raw:string) {
  return priceRequest(raw)==="precio" ||
    /^(?:deseo |quiero |quisiera )?(?:saber |conocer )?(?:el |su )?(?:precio|costo|valor|cotizar|cuanto cuesta|cuanto esta)$/.test(normalizeRequest(raw));
}

type Request = { query?:string; place?:string; clarification?:string; watts?:string; modelName?:string };
export const fanPower=(q:string)=>/^(?:(?:precio|cotizar|cuanto cuesta) (?:del |el |de )?)?ventilador(?: de)? ([1-9]\d{0,3}) ?w$/.exec(q)?.[1];

// The only allowed output for a group of messages is a read-only quote
// or a question. A quantity, order confirmation or payment must stand alone.
export function webQuoteRequest(messages:string[]):Request|undefined {
  if(!messages.length || messages.length>5 || messages.some(m=>m.length>140))return;
  const ice=messages.some(m=>isIceDispenser(normalizeRequest(m)));
  let query:string|undefined, place:string|undefined, clarification:string|undefined, watts:string|undefined, modelName:string|undefined;
  for(const raw of messages){
    if(protectedInquiry(raw) || /[<>@:$\/]|\d[.,]\d/.test(raw))return;
    const text=normalizeRequest(raw);
    if(ice){
      if(!isIceDispenser(text) && !shortPriceQuestion(raw) && !isGreeting(text))return;
      clarification=iceDispenserQuestion;
      continue;
    }
    if(shortPriceQuestion(raw) || /^(?:quiero comprar|deseo comprar|hola|buenas|por favor)$/.test(text))continue;
    const region=provinceQuestion(text);
    if(region) {
      if(place && region!==place)return;
      place=region;
      continue;
    }
    const destination=/ (?:para|con envio a) ([a-z]+(?: [a-z]+){0,2})$/.exec(text);
    const city=destination && deliveryDestination(destination[1]);
    if(city && place && city!==place)return;
    if(city)place=city;
    const subject=(city ? text.slice(0,destination!.index) : text)
      .replace(/^(?:(?:y|el|la|un|una|precio|precios|del|de|cotizar|busco|quiero|tienes|tienen|cuanto cuesta) )+/,"")
      .replace(/ (?:precio|precios)$/,"");
    const alexaKids = /^(?:(?:stock|disponibilidad) (?:de |del )?)?(?:amazon )?(?:alexa(?: echo)?|echo)(?: (dot|pop))? kids?(?: en stock| disponibles?)?$/.exec(subject);
    let name:string|undefined;
    if(/^maquinas? (?:de |para )?(?:hacer |fabricar )?(?:cubitos? de )?hielo(?: en (?:cubitos|cubos))?$/.test(subject))
      name="maquina para hacer hielo";
    else if (alexaKids) {
      const variant = alexaKids[1];
      name = variant ? `echo ${variant} kids` : "alexa kids";
      modelName = variant ? `Echo ${variant === "dot" ? "Dot" : "Pop"} Kids` : "Alexa Kids";
    }
    else if(/^(?:consola )?(?:stick game|game stick)$/.test(subject))name="game stick";
    else if(/^(?:unidad )?ventilador(?:es)? grandes?$/.test(subject)){
      clarification="¿Buscas un ventilador grande de pedestal, de pared o industrial? Así te muestro los modelos con precio y foto.";
    }else if(fanPower(subject)){
      watts=fanPower(subject);
      name="ventilador "+watts+"w";
    }else if(companionShopping(subject))name=subject;
    else if((messages.length>1 || city) && (cartCategory(subject) || /^[a-z]{1,4}\d{2,6}$/.test(subject) && !/^p\d+$/.test(subject)))
      name=subject;
    else return;
    if(name && query && query!=="precio de "+name)return;
    if(name)query="precio de "+name;
  }
  if(clarification && (query || place))return;
  if(query || clarification || place)return {query,place,clarification,watts,modelName};
}

export async function quoteOnly(tx:Prisma.TransactionClient,request:Request,number:string,cart:Cart,policy:Policy):Promise<Answer|undefined>{
  if(request.clarification===iceDispenserQuestion && (cart.pendingUnits || cart.quantity || cart.asking))return;
  if(request.clarification)return {kind:"ask",text:request.clarification,cart:{}};
  if(!request.query)return;
  const quote=await planCart(tx,"WEB",request.query,number,{noPhotos:cart.noPhotos},[],policy);
  if(!quote || !["ask","select"].includes(quote.kind) || !quote.cart.choices?.length || quote.cart.webOrder){
    if(request.watts)return {kind:"ask",cart:{},text:"No tengo confirmado el ventilador de "+request.watts+" W. ¿Qué marca o modelo aparece en la etiqueta? Así reviso el precio correcto."};
    if(request.modelName)return {kind:"ask",cart:{},text:`No tengo stock confirmado de ${request.modelName}. ¿Quieres revisar otra versión?`};
    return;
  }
  if(request.place){
    const note="Para "+request.place+", el costo de envío se confirma aparte.";
    quote.text=note+(quote.optionNote?" ":"\n")+quote.text;
    if(quote.kind==="select")quote.optionNote=note+(quote.optionNote?" "+quote.optionNote:"\n");
  }
  return quote;
}
