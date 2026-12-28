import { words } from "./astra-policy";
import { exactTechnicalFact } from "./astra-product-facts";
import { currentOptions, identities } from "./astra-catalog-retrieval";
import { safeConsultation } from "./store-consultation";
import { descriptionFacts, imageFacts, fieldFor, genericSpec, technicalQuery } from "../app/asistente/prueba-astra/catalog-reader-node";

const unconfirmed="Por ahora no puedo confirmarte ese dato para este modelo. Si tienes una foto de la etiqueta o del manual, compártela y lo revisamos.";
const commercial=/\b(?:precio\w*|cuesta\w*|stock|disponibilidad|cotiza\w*|envio\w*|pedidos?|garantia)\b/;

export function answerFromProductFacts(question:string, facts:string[]) {
  const q=words(question);
  const field=fieldFor(q);
  const qualifier=technicalQuery(q).split(" ").filter(t=>t.length>1 || /\d/.test(t));
  const feature=field?.[2]==="esa función" ? q.match(field[0])?.[0] : undefined;
  const matches=facts.filter(line=>{
    const fact=words(line);
    const has=(term:string)=>(" "+fact+" ").includes(" "+term+" ") ||
      (term.length>3 && (" "+fact+" ").includes(" "+term.replace(/s$/,"")+"s "));
    if(!qualifier.every(has) || (feature && !has(feature)))return false;
    if(/\b(?:incluye|trae|viene con)\b/.test(q) && !/\b(?:incluye|incluid[oa]s?|trae|contenido|viene con|no viene con|sin)\b/.test(fact))return false;
    if(field?.[2]==="la potencia" && !/\d\s*(?:kw|w|watts?|vatios?)\b/.test(fact))return false;
    if(field?.[2]==="el voltaje o la corriente" && /\b(?:voltaje|voltios?|tension)\b/.test(q) &&
      !/\d\s*(?:v|voltios?)\b/.test(fact))return false;
    return field ? field[1].test(fact) : qualifier.length>0 || genericSpec(q);
  });
  if(!matches.length)return;
  if(!genericSpec(q) && matches.length>1 && /^(?:cuanto|cuanta|cuantos|cuantas|que) /.test(q)) {
    const amounts=new Set(matches.flatMap(line=>line.match(/\d+(?:[.,]\d+)?\s*(?:w|v|kg|cm|mm|h|mah)\b/gi) ?? [])
      .map(amount=>amount.toLowerCase().replace(/\s+/g,"")));
    if(amounts.size>1)return;
  }
  return [...new Set(matches)].slice(0,genericSpec(q)?2:1).map(line=>line.replace(/[.]+$/,"")+".").join(" ");
}

export async function webProductQuestion(code:string, question:string, readImage:boolean) {
  if(!safeConsultation(question) || commercial.test(words(question)))
    return "Aquí puedes preguntarme por las características de esta ficha. Para precios, pedidos o envíos, escríbeme en el chat.";
  const product=(await identities()).find(p=>p.code===code);
  const [card]=product ? await currentOptions([product]) : [];
  if(!product || !card || card.artwork?.conflict)return unconfirmed;
  const imageRequested=/\b(?:que dice la (?:foto|imagen))\b/.test(words(question));
  const local=imageRequested ? undefined : answerFromProductFacts(question,descriptionFacts(card));
  const photo=local || !readImage ? undefined : answerFromProductFacts(question,await imageFacts(card));
  const found=local ?? photo ?? await exactTechnicalFact(product,question);
  if(!found || found.length>440 || /https?:|www\.|@|[<>]|s\s*\//i.test(found) ||
    words(found).includes(words(card.name)) || (" "+words(found)+" ").includes(" "+words(code)+" "))return unconfirmed;
  if(local || photo)return found;
  return found;
}
