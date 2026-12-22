import {words,type Policy,baseBehavior} from "./astra-policy";
export const behavior=(p?:Policy)=>p?.training?.behavior??baseBehavior;
export const automaticReplies={
  product:"¿Qué producto buscas? Puedes enviarme el modelo o una foto.",
  budget:"¿Qué producto buscas y qué presupuesto tienes en mente?",
  usage:"¿Para qué lo necesitas? Así puedo buscar una opción adecuada.",
  units:"¿Qué modelo te interesa y cuántas unidades necesitas?",
};
export function matchRule(p:Policy,raw:string){
  const text=words(raw);
  return p.rules.find(r=>(" "+text+" ").includes(" "+words(r.phrase)+" "));
}
export function verifiedRule(p:Policy,raw:string){
  const rule=matchRule(p,raw);
  if(!rule?.automatic || !p.enabled || words(raw)!==words(rule.phrase) || !Object.hasOwn(automaticReplies,rule.automatic))return;
  const q=words(raw);
  if(!/^[\p{L}\s¿?¡!.,]+$/u.test(raw)||q.split(" ").length<2||
    !/\b(?:ofertas?|promociones?|informacion|consultar|interesa|comprar|productos?|modelos?|novedades|venden|busco|catalogo|cotizar|opciones|ayuda)\b/.test(q)||
    /\b(?:no|asesor\w*|ayuda tecnica|pago\w*|pague|pedido\w*|falla\w*|reclamo\w*|cuenta|abono|banco|dni|devolucion|cambio|envio\w*|garantia|cajon\w*|cajas?|queja|compre|yape\w*|plin\w*|transfer\w*|boleta|factura|reembolso|comprobante|cancel\w*|revis\w*|deposite)\b/.test(q))return;
  return automaticReplies[rule.automatic];
}

export const limaDay=(now=Date.now())=>new Date(now-5*3600000).toISOString().slice(0,10);

// Rank only eligible candidates already retrieved by this search. Never inject a SKU or change its price.
export function priority<T extends {code:string}>(rows:T[],query:string,p?:Policy,day=limaDay()){
  const campaigns=p?.training?.campaigns;
  if(!campaigns?.length || rows.length<2 || /\d|\b(?:barat\w*|econom\w*|menor|mayor precio|ordenar|presupuesto|compar\w*|primer\w*|segund\w*|tercer\w*|opcion|foto|imagen)\b/.test(words(query)))return rows;
  const codes=campaigns.filter(c=>c.enabled && c.start<=day && day<=c.end).flatMap(c=>c.codes);
  if(!codes.length || rows.some(r=>(" "+words(query)+" ").includes(" "+words(r.code)+" ")))return rows;
  const rank=(r:T)=>{const i=codes.indexOf(r.code);return i<0?Infinity:i;};
  return rows.slice().sort((a,b)=>rank(a)-rank(b));
}

export function closingQuestion(p:Policy|undefined,fallback:string){
  const formal=p?.tone==="formal";
  switch(p?.training?.closing){
    case "quantity":return formal?"¿Cuántas unidades necesita?":"¿Cuántas unidades necesitas?";
    case "interest":return formal?"¿Le interesa este modelo?":"¿Te interesa este modelo?";
    default:return fallback;
  }
}
