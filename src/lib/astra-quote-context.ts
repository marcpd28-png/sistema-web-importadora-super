import { normalizeRequest } from "./astra-sales-context";
import { getPublicProductName } from "./product-name";

type Item = {name:string;code:string;technicalSpecs?:string|null};
// Interpret only a complete answer to the last bot question.
export function replyInContext(previous:string, texts:string[], choices:number, compare=false) {
  if (!texts.length || texts.length>3 || texts.some(t=>/[<>@%+-]|\d{7}/.test(t))) return;
  const raw=texts.join(" ").trim();
  if (/qué presupuesto tienes para buscar otra opción\?$/i.test(previous) &&
      /^(?:s\/\.?\s*)?[1-9]\d{0,4}(?:[.,]\d{2})?(?: soles)?$/i.test(raw))
    return "presupuesto "+raw;
  if (!choices || /[/:$]|\d[.,]\d/.test(raw)) return;
  const q=normalizeRequest(raw);
  if (compare && choices===2 && /^(?:quiero |prefiero )?(?:el|la) anterior$/.test(q)) return "opcion 1";
  if (choices===1 && /^(?:quiero |prefiero )?es[ea] (?:quiero )?[1-9]\d{0,2} unidades?$/.test(q))
    return q.match(/\d+/)![0]+" unidades";
  if (choices>1 && texts.length>1 &&
      /^(?:quiero )?(?:el |la |opcion )?(?:primer[oa]?|segund[oa]|tercer[oa]?|[123]) (?:quiero )?[1-9]\d{0,2} (?:unidades?|piezas?)$/.test(q)) return q;
}
const title=(p:Item)=>normalizeRequest(getPublicProductName(p.name));
const fan=/\b(?:ventilador(?:es)?|fans?)\b/;
const mount=/\b(pedestal|pie|mesa|piso|pared|techo|foco|mano)\b/;
const device=/\b(?:celulares?|celular|smartphones?|laptops?|notebooks?|carros?|autos?|computadora|pc|cpu|sombrero|gorra)\b/;

// Text inside a specification may describe a different product (a cooler
// with ice or a screwdriver included with a tablet, for example).
export function quoteIdentity(p:Item,query:string) {
  if (!fan.test(query) && !/\b(?:maquinas?|destornillador(?:es)?|baterias?|robots?)\b/.test(query)) return true;
  const name=title(p);
  if (fan.test(query) && !device.test(query)) {
    if(device.test(name)||!fan.test(name)) return false;
  }
  if (/\bmaquinas? (?:para (?:hacer )?|de )?hielo\b/.test(query))
    return /\bmaquinas? (?:para (?:hacer )?|de )?hielo\b/.test(name);
  if (/\bdestornillador(?:es)?\b/.test(query)) return /\b(?:destornillador|desarmador)(?:es)?\b/.test(name);
  if (/^baterias?$/.test(query)) return /^(?:sq |pla )?baterias?\b/.test(name);
  if (/\brobots?\b/.test(query)&&! /\bcamaras?\b/.test(query) && /\bcamara robot\b/.test(name)) return false;
  return true;
}

export function fanPosition(item:Item) {
  const text=title(item)+" "+normalizeRequest(item.technicalSpecs||"");
  return {floor:/\bpiso\b/.test(text),table:/\bmesa\b/.test(text),stand:/\b(pedestal|parante|de pie)\b/.test(text)};
}

// For broad questions, show different types before near-identical variants.
export function variedOptions<T extends Item>(ordered:T[],query:string) {
  if (query==="ventilador piso mesa") {
    const floor=ordered.find(p=>fanPosition(p).floor);
    const table=ordered.find(p=>p!==floor&&fanPosition(p).table);
    return [...new Set([...(floor?[floor]:[]),...(table?[table]:[]),...ordered])].slice(0,3);
  }
  if (!fan.test(query)||mount.test(query)||device.test(query)) return ordered.slice(0,3);
  const groups=[/\b(?:pie|pedestal)\b/,/\b(?:mesa|piso)\b/,/\b(?:techo|foco|pared)\b/];
  const selected=new Set<T>();
  for(const re of groups) {
    const item=ordered.find(p=>!selected.has(p)&&re.test(title(p)));
    if(item) selected.add(item);
  }
  return [...new Set([...selected,...ordered])].slice(0,3);
}

const colorGroups = [
  ["rosa","rosada","rosado","pink","rosita"], ["azul","blue","asul"], ["rojo","roja","red"],
  ["negro","negra","black"], ["blanco","blanca","white"], ["verde","green"], ["gris","grey","gray"],
  ["morado","morada","purple","lila"], ["amarillo","amarilla","yellow"], ["celeste"],
  ["naranja","orange"], ["dorado","dorada","gold"], ["plateado","plateada","silver"], ["beige"],
];

// A color without a product noun can narrow a quote, never start a catalog-wide search.
export function colorReply(text:string) {
  const q=normalizeRequest(text);
  if(!q || q.length>96)return;
  const colors:string[][]=[];
  for(const token of q.split(" ")) {
    const group=colorGroups.find(g=>g.includes(token));
    if(group) { if(!colors.includes(group)) colors.push(group); continue; }
    if(!/^(?:es|era|crei|quiero|quisiera|prefiero|busco|tengo|tiene[ns]?|hay|viene|modelo|solo|seria|si|ese|esa|este|esta|el|la|lo|las|los|uno?|una|de|del|en|color|colores|que|y|o|pero|me|gusta|gustaria|precio|precios|cuanto|cuesta|sale|tendran|tendra|por|favor|disponible|stock)$/.test(token))return;
  }
  if(colors.length)return colors;
}

export function quoteFragment(q:string) {
  return /^(?:(?:un|una|en|el|la|quiero|quisiera|deseo|de|con|modelo|color|para|mas|tiene|tendra|que|viene) )*(?:blanc[oa]|negr[oa]|azul|rosad[oa]|roj[oa]|portatil|grande|pequen[oa]|aspas(?: abiertas)?|\d{1,2} pulgadas|inalambric[oa])$/.test(q);
}

export function contextualModel(q:string,offered:Item[]) {
  if (!offered.length) return;
  const all=(pattern:RegExp)=>offered.every(p=>pattern.test(title(p)));
  if (all(/\b(?:tablet|blackview link)\b/)) {
    if (/^(?:tienes? (?:la |el )?|precio (?:de )?)?(?:tablet )?blackview (?:tab )?20 ?kids$/.test(q))
      return "precio de tablet blackview tab 20 kids";
    const code=/^0(\d{3,4}) (blue|pink|grey|gray|black)$/.exec(q);
    if(code && offered.some(p=>p.code.toLowerCase()==="o"+code[1]+"-"+code[2]))
      return "precio de o"+code[1]+" "+code[2];
  }
  if (all(/\bjbl\b/) && /^(?:no )?(?:tienes? |tienen |precio (?:de )?)?(?:el )?xtreme [1-9]$/.test(q))
    return "precio de parlante jbl "+q.slice(q.indexOf("xtreme"));
  if (all(fan) && /^(?:quiero |tienen |busco )?(?:un |los )?(?:ventilador(?:es)? )?(?:mas )?(?:grandes? )?(?:de )?(?:piso (?:o|y) mesa|mesa (?:o|y) piso)$/.test(q))
    return "precio de ventilador piso mesa";
  if (all(fan) && /^(?:ventilador )?(?:mas grande )?(?:de )?16 o 18(?: pulgadas)? con (?:parante|pedestal)$/.test(q))
    return "precio de ventilador pedestal 16 18";
}

export function quoteFollowup(texts:string[]) {
  const parts=texts.map(normalizeRequest).filter(Boolean);
  if(!parts.length || parts.length>2) return;
  if (/^(?:dije |quiero )?cargador portatil$/.test(parts[0]) && parts[1]==="para celular")
    return "precio de cargador portatil para celular";
  if (parts.length===2 && !/^(?:me puedes? cotizar|precio|cuanto cuesta|cual es|por favor)$/.test(parts[1])) return;
  if (/^(?:(?:no )?tienes? (?:la |el )?)?(?:(?:tablet )?blackview (?:tab )?20 ?kids|xtreme [1-9])$/.test(parts[0]) ||
      /^(?:son los unicos|otro modelo|otras opciones)$/.test(parts[0])) return parts[0];
}
