import { words } from "./astra-policy";
import { exactTechnicalFact } from "./astra-product-facts";
import { currentOptions, identities } from "./astra-catalog-retrieval";
import { safeConsultation } from "./store-consultation";
import { descriptionFacts, imageFacts, fieldFor, genericSpec, technicalQuery } from "../app/asistente/prueba-astra/catalog-reader-node";

const unconfirmed="Por ahora no puedo confirmarte ese dato para este modelo. Si tienes una foto de la etiqueta o del manual, compártela y lo revisamos.";
const commercial=/\b(?:precio\w*|cuesta\w*|stock|disponibilidad|cotiza\w*|envio\w*|pedidos?|garantia)\b/;

function naturalProductFact(fact:string, question:string) {
  const detail=fact.replace(/^[\s·:–-]*(?:caracter[ií]stica\s*\d+\s*[·:–-]\s*)+/i,"")
    .replace(/[.\s]+$/,"");
  if(!detail)return "";
  const camera=/^c[aá]mara\s+(?:de\s+)?(full\s*hd|\d{3,4}\s*p|[248]k)$/i.exec(detail);
  if(camera){
    const resolution=/^full/i.test(camera[1])?"Full HD":camera[1].replace(/\s/g,"").replace(/k$/i,"K");
    return "La cámara graba en "+resolution+".";
  }
  const capability=/^(visi[oó]n nocturna|audio bidireccional)(?: y .+)?$/i.exec(detail);
  if(capability && !/\b(?:no|sin|excepto|opcional)\b/i.test(detail)) {
    const feature=capability[1].toLowerCase();
    const onlyAsked=question.replace(/^(?:y )?(?:tiene|cuenta con|trae) /,"")===words(feature);
    return "Sí, tiene "+(onlyAsked ? feature : detail.charAt(0).toLowerCase()+detail.slice(1))+".";
  }
  if(/^bater[ií]a recargable$/i.test(detail))return "La batería es recargable.";
  const reading=/^(potencia|voltaje|autonom[ií]a)\s*(?:[·:]\s*|de\s+)(.+)$/i.exec(detail);
  if(reading){
    const label=reading[1].toLowerCase();
    return (label==="voltaje"?"El ":"La ")+label+" es de "+reading[2]+".";
  }
  if(/^(?:incluye|trae|viene|tiene|soporta|cuenta|es|funciona|no|puedes|usa|admite)\b/i.test(detail))return detail+".";
  return "La ficha indica «"+detail+"».";
}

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
  return [...new Set(matches.map(line=>naturalProductFact(line,q)).filter(Boolean))].slice(0,genericSpec(q)?2:1).join(" ") || undefined;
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
  return found;
}
