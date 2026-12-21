import test from "node:test";
import assert from "node:assert/strict";
import { planCart } from "./astra-chat-cart";
import { cartonRequest } from "./astra-commerce";
import { prisma } from "./prisma";
import { contextualModel, quoteFollowup, quoteIdentity, variedOptions } from "./astra-quote-context";

const tablet = { name: "TABLET TAB 20 BLUE", code: "O842-BLUE" };
const choices = ["VM120", "VM121"];

test("No ofrece accesorios ni cámaras por una coincidencia secundaria", () => {
  const cooler = { name:"VENTILADOR PARA CELULAR", code:"N2016" };
  assert.equal(quoteIdentity(cooler,"ventiladores"),false);
  assert.equal(quoteIdentity(cooler,"ventilador para celular"),true);
  assert.equal(quoteIdentity(cooler,"maquina de hielo"),false);
  assert.equal(quoteIdentity(tablet,"destornillador"),false);
  assert.equal(quoteIdentity({ name:"CAMARA ROBOT WIFI",code:"P1098" },"robot"),false);
  const rows = ["pie","pie","mesa","techo"].map((type,i)=>({name:"ventilador de "+type,code:String(i)}));
  assert.deepEqual(variedOptions(rows,"ventilador").map(p=>p.code),["0","2","3"]);
});

test("Acota los mensajes separados a consultas del modelo y respeta cambios de intención", () => {
  assert.equal(quoteFollowup(["Xtreme 5","?","Me puede cotizar"]),"xtreme 5");
  assert.equal(quoteFollowup(["Xtreme 5","cancelar"]),undefined);
  assert.equal(quoteFollowup(["Dije cargador portátil","Para celular"]),"precio de cargador portatil para celular");
  assert.equal(contextualModel("0842 blue",[tablet]),"precio de o842 blue");
  assert.equal(contextualModel("0843 blue",[tablet]),undefined);
  assert.ok(cartonRequest("Cuántas unidades viene en un cajón? Y el precio"));
  assert.equal(cartonRequest("Qué incluye la caja"),false);
});

test("Los detalles después de cotizar conservan las opciones sin crear pedidos",async()=>{
  for(const channel of ["WHATSAPP","MESSENGER"] as const){
    for(const text of ["Un blanco","PORTATIL","Tendrá el que viene con aspas?","sí claro","Y sus características"]){
      const response=await planCart(prisma,channel,text,"P-1234567890",{choices});
      assert.equal(response?.kind,"ask",text);
      assert.deepEqual(response.cart.choices,choices);
      assert.equal(response.cart.webOrder,undefined);
      if(text.includes("características")) assert.equal(response.cart.detailChoice,true);
    }
    assert.equal(await planCart(prisma,channel,"[Audio]","P-1234567890",{choices}),undefined);
  }
});
