import {existsSync,readFileSync,readdirSync,writeFileSync} from "node:fs";
import ts from "typescript";

// Only business descriptions and approved public catalog values leave this generator.
// Never include arbitrary source literals, chat messages, payment identifiers or credentials.
const path=name=>"src/lib/"+name+".ts";
const files=new Map();
function source(name){
  if(!files.has(name)){
    const code=readFileSync(path(name),"utf8");
    files.set(name,ts.createSourceFile(path(name),code,ts.ScriptTarget.Latest,true));
  }
  return files.get(name);
}
function declaration(file,key){
  for(const stmt of source(file).statements){
    if(!ts.isVariableStatement(stmt))continue;
    const v=stmt.declarationList.declarations.find(d=>d.name.getText()===key);
    if(v?.initializer)return ts.isAsExpression(v.initializer)?v.initializer.expression:v.initializer;
  }
  throw Error("Revisar "+file+" / "+key);
}
function literal(v){
  if(!ts.isStringLiteral(v))throw Error("Valor no literal en "+v.getSourceFile().fileName);
  return v.text;
}
function object(v,read){
  if(!ts.isObjectLiteralExpression(v))throw Error("Objeto esperado");
  return Object.fromEntries(v.properties.map(p=>[p.name.text,read(p.initializer)]));
}
const codes=(file,key)=>declaration(file,key).elements.map(literal).join(", ");
const extra={
  "Ventilador de Messenger":[literal(declaration("bot-corrections/messenger-fan","FAN_RULE"))],
  "Máquina de hielo N1434":[literal(declaration("bot-corrections/messenger-order","ICE_RULE"))],
  "Mascota inteligente":[literal(declaration("bot-corrections/messenger-pet","PET_RULE"))],
  "Códigos excluidos":[
    "Pausa para ventas por chat · "+codes("astra-eligibility","inactiveCodes"),
    "Exclusión del catálogo público · "+codes("public-product-blocklist","BLOCKED_PUBLIC_PRODUCT_CODES")
  ],
  "Precios en revisión":["Revisar si el importe es S/ 1 o inferior · "+codes("astra-eligibility","reviewPrices")],
  "Ortografía y abreviaturas":Object.entries(object(declaration("astra-spelling","variants"),literal)).map(([term,variants])=>term+" ← "+variants.split(" ").join(", ")),
  "Imágenes ya revisadas":Object.values(object(declaration("astra-reviewed-sheets","sheets"),v=>object(v,literal))).map(s=>
    s.label+" · "+(s.code?s.code+" · "+(s.note==="exact"?"Coincidencia exacta":s.note):s.question)),
};
let topic="";
const entries=[];
const guide=JSON.parse(readFileSync("scripts/superbot-ajustes.json","utf8"));
const keys=new Set(declaration("astra-options","optionKeys").elements.map(literal));
for(const line of readFileSync("scripts/superbot-reglas.txt","utf8").split(/\r?\n/)){
  if(!line.trim())continue;
  if(line.startsWith("# ")){topic=line.slice(2);continue;}
  const [names,title,description,example,edit="",...other]=line.split("|");
  if(!topic||!title||!description||!example||other.length||entries.some(x=>x.title===title))throw Error("Revisar ficha "+line);
  const sources=names.split(" ").map(n=>{
    const file=existsSync(path(n))?n:"astra-"+n;
    source(file);
    return file;
  });
  const meta=guide[title]??[];
  if(!edit && !meta.length) throw Error("Falta justificar o configurar "+title);
  const inline=meta.length>=4;
  if(inline && !keys.delete(meta[0])) throw Error("Ajuste repetido o desconocido "+title);
  const target=edit||(inline?"Aquí":meta.length>=2?meta[0]:"");
  entries.push({topic,title,description,example,edit:target,sources,details:extra[title]??[],
    option:inline?meta[0]:"", note:meta[1]??meta[0]??"", scope:(inline?meta[4]:meta[2])??"",
    choices:inline?meta.slice(2,4):[]});
  delete guide[title];
}
if(keys.size||Object.keys(guide).length) throw Error("Revisar ajustes "+[...keys,...Object.keys(guide)].join(", "));
for(const key of Object.keys(extra))if(!entries.some(x=>x.title===key&&x.details.length))throw Error("Falta detalle de "+key);
const core=readdirSync("src/lib").filter(f=>/^(?:astra-|super-bot|shop-assistant|web-assistant|web-order|whatsapp-draft|web-chat|web-inbox)/.test(f)&&f.endsWith(".ts")&&!f.endsWith(".test.ts")&&!f.endsWith("-types.ts")).map(f=>f.slice(0,-3));
const missing=core.filter(f=>!files.has(f));
if(missing.length)throw Error("Documenta los módulos nuevos de Superbot en scripts/superbot-reglas.txt · "+missing.join(", "));
writeFileSync("src/lib/superbot-directory.json",JSON.stringify(entries,null,2)+"\n");
console.log(entries.length+" fichas · "+files.size+" módulos · "+core.length+" módulos principales revisados");
