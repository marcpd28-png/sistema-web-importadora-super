import {words,type Policy} from "./astra-policy";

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
