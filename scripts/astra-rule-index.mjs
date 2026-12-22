import "./superbot-directory.mjs";
import {readdirSync,readFileSync,writeFileSync} from "node:fs";
import ts from "typescript";
const groups=[
  ["Centro de entrenamiento",/training|policy/],["Pagos, entrega y posventa",/payment|shipping|after-sales|commerce/],
  ["Precios y negociación",/price|negotiation|selling/],["Fotos y audios",/photo|visual|sheet|media|gallery|voice|posts/],
  ["Productos y catálogo",/catalog|product|contents|alternative|bundle|shop-assistant/],
  ["Pedidos y seguimiento",/sale|follow|quote/],["Conversación",/context|affirmative|continuity|inquiries|draft/]
];
const cases=[];
for(const f of readdirSync("src/lib").filter(f=>/^(astra-|super-bot|whatsapp-draft|web-assistant|shop-assistant).*\.test\.ts$/.test(f)).sort()){
  const group=groups.find(([,re])=>re.test(f))?.[0]??"Decisiones y revisión";
  const src=ts.createSourceFile(f,readFileSync("src/lib/"+f,"utf8"),ts.ScriptTarget.Latest,true);
  function visit(node){
    if(ts.isCallExpression(node)&&/^(test|it)$/.test(node.expression.getText(src))){
      const title=node.arguments[0];
      if(title&&(ts.isStringLiteralLike(title)||ts.isTemplateExpression(title))){
        const text=ts.isTemplateExpression(title)?[title.head.text,...title.templateSpans.map(s=>s.literal.text)].join("…"):title.text;
        cases.push([group+(f.includes(".integration.")?" · integración":""),text.replace(/\d{7,}/g,"…").replace(/\s+/g," ").trim()]);
      }
    }
    ts.forEachChild(node,visit);
  }
  visit(src);
}
if(!cases.length)throw Error("Índice de pruebas vacío");
writeFileSync("src/lib/astra-rule-index.json",JSON.stringify(cases,null,2)+"\n");
console.log(cases.length+" casos documentados");
