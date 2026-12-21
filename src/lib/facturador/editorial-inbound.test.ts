import { test } from "node:test";
import assert from "node:assert/strict";
import { productSpecs } from "../astra-product-specs";
import { mergeIncoming } from "./editorial-inbound";

test("N2564: simulated editor field, seven published facts, stable on reread", () => {
  const lines = ["Batería: Recargable","Diseño: Tipo mano para cuello","Masaje relajante tipo manito.","Batería recargable de larga duración.","Diseño ergonómico para cuello.","Funcionamiento silencioso.","Ligero, portátil e ideal para regalo."];
  const row = {name_long:"<p>ESPECIFICACIONES TÉCNICAS<br>"+lines.join("<br>")+"</p>",factory_code:null};
  const first = mergeIncoming(row,null,[]);
  assert.equal(first.review,false);
  assert.equal(first.additions.length,7);
  const card = {technicalSpecs:first.technicalSpecs,specifications:first.additions,specsPublished:true};
  const answer = productSpecs(card as Parameters<typeof productSpecs>[0],undefined,undefined,true);
  assert.equal(answer?.split("\n").length,7);
  assert.match(answer!,/Funcionamiento silencioso/);
  for (const payload of [row,{}, {...row,factory_code:lines.slice(0,2).join(" | ")}]) {
    assert.deepEqual(mergeIncoming(payload,first.technicalSpecs,first.additions),
      {technicalSpecs:first.technicalSpecs,additions:[],review:false});
  }
});

test("additive table and summary, with no HTML, unlabelled part numbers or conflicting values",()=>{
  const old = "- **Potencia:** 25 W";
  const row = {name_long:"<table><tr><th>Color</th><td>Azul</td></tr></table>",factory_code:"Color: Azul | Peso: 50 g"};
  const plan = mergeIncoming(row,old,[]);
  assert.equal(plan.technicalSpecs,old+"\n- **Color:** Azul\n- **Peso:** 50 g");
  assert.equal(plan.review,false);
  assert.equal(mergeIncoming({factory_code:"Potencia: 20 W"},old,[]).review,true);
  for (const payload of [{name_long:null},{factory_code:"AB-123"},{name_long:"<script>alert(1)</script>"},{name_long:"Precio: 100"}])
    assert.equal(mergeIncoming(payload,old,[]).technicalSpecs,old);
});
