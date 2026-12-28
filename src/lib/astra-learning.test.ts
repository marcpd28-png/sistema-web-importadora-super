import assert from "node:assert/strict";
import test from "node:test";
import { learnable, lessonKey, eligibleLesson, detectLesson } from "./astra-learning";
import { defaults } from "./astra-policy";
import type { QualityTurn } from "./astra-quality";

const q = "Cotizar la cámara EZVIZ H9C 3K";
const camera = {code:"O802",name:"(O802) H9C 3K EZVIZ DOBLE LENTE EXTERIOR",category:"Cámaras y grabadores de seguridad",brand:null};
const other = {...camera,code:"O810",name:"(O810) H9C 2K EZVIZ DOBLE LENTE EXTERIOR"};
const charger = {...camera,code:"O220",name:"Cargador para scooter Xiaomi 6 Ultra", category:"Cargadores"};
const scooter = {...camera,code:"O1009",name:"Scooter eléctrico Xiaomi 6 Ultra GL", category:"Movilidad"};
const question = "Scooters xiomi 6 ultra";
const catalog = [camera,other,charger,scooter];

test("Solo se aprende una consulta concreta por canal, nunca contactos, pedidos o respuestas breves", () => {
  assert.equal(lessonKey("WEB",q),lessonKey("WEB","CAMARA EZVIZ H9C 3K"));
  assert.notEqual(lessonKey("WEB",q),lessonKey("MESSENGER",q));
  assert.notEqual(lessonKey("WEB",q),lessonKey("WEB","Cámara EZVIZ H9C 2K"));
  for(const raw of ["Sí","1 unidad","cámara","scooter Xiaomi","cómo pagar","Quiero enviar una foto",
    "Ya pagué la cámara H9C","Mi DNI 12345678 cámara H9C","cámara H9C 987 456 321","cámara H9C correo@example.org",
    "cámara H9C en Av. Perú 123","cámara H9C S/ 59","cámara H9C y scooter X12","no quiero cámara H9C",
    "precio de la cámara H9C con envío","cámara H9C para repuesto","cámara H9C 3K 2 unidades"]) {
    assert.equal(learnable(raw),undefined,raw);
  }
  assert.equal(lessonKey("WEB",q,{...defaults,corrections:false}),undefined);
  assert.equal(lessonKey("WEB",q,{...defaults,interpretNames:false}),undefined);
});

test("Una aprobación no puede ignorar versión, familia, marca conocida ni un SKU explícito diferente",()=>{
  assert.ok(eligibleLesson(q,camera,catalog));
  assert.ok(!eligibleLesson(q,other,catalog));
  assert.ok(eligibleLesson(question,scooter,catalog));
  assert.ok(!eligibleLesson(question,charger,catalog));
  assert.ok(!eligibleLesson("Scooter Segway 6 Ultra",scooter,catalog));
  assert.ok(!eligibleLesson("cámara O810",camera,catalog));
  assert.ok(eligibleLesson("Cámara Ezvizzx H9C 3k",camera,catalog));
  assert.ok(!eligibleLesson("Cámara Ezvizzx H9C 4k",camera,catalog));
});

const turn=(role:QualityTurn["role"],content:string,minutes:number):QualityTurn=>({
  role,content,createdAt:new Date(minutes*60_000),id:String(minutes),
});
test("El monitor propone el SKU de una asesora únicamente si corrige el mismo tema",()=>{
  const group=[turn("customer",q,0),turn("bot","¿Qué producto y cuántas unidades necesitas?",1)];
  const codes=new Set(["O802","O810"]);
  const input=turn("agent","Cámara EZVIZ (O802)",4);
  assert.equal(detectLesson(group,"0",codes)?.suggestion,null);
  assert.equal(detectLesson([...group,input],"0",codes)?.suggestion,"O802");
  assert.equal(detectLesson([...group,turn("customer","1 unidad",2),input],"0",codes)?.suggestion,"O802");
  assert.equal(detectLesson([...group,turn("customer",question,2),input],"0",codes)?.suggestion,null);
  assert.equal(detectLesson([...group,turn("agent","O802 y O810",3)],"0",codes)?.suggestion,null);
  assert.equal(detectLesson([...group,turn("agent","O802",45)],"0",codes)?.suggestion,null);
  assert.equal(detectLesson([group[0],turn("bot","H9C (O802) a S/ 269",1)],"0",codes),undefined);
  assert.equal(detectLesson([group[0],turn("bot","H9C agotado, alternativa O810",1),input],"0",codes),undefined);
});

test("Las fotos se aíslan de pagos, posventa, datos y cambios de tema",()=>{
  const image={...turn("customer","Foto de producto",1),imageId:"attached"};
  const codes=new Set(["O802"]);
  const reply=turn("agent","O802",3);
  assert.equal(detectLesson([image,reply],"1",codes)?.imageId,"attached");
  assert.equal(detectLesson([image,reply],"1",codes)?.suggestion,"O802");
  for (const text of ["Ya pagué","No funciona","Mi comprobante","Necesito una devolución"]) {
    assert.equal(detectLesson([turn("customer",text,0),image,reply],"1",codes),undefined);
  }
  assert.equal(detectLesson([image,turn("customer",question,2),reply],"1",codes)?.suggestion,null);
});
