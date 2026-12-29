import test from "node:test";
import assert from "node:assert/strict";
import { canManageMessaging } from "./auth";
import { quoteUsage } from "./astra-usage";
import { per, periodStart } from "./astra-usage-report";

test("Consumo requiere administrador habilitado",()=>{
  const email="prueba@example.invalid";
  assert.equal(canManageMessaging(null),false);
  for (const role of ["ASESOR","PROMOTOR","USERSHOP"] as const)
    assert.equal(canManageMessaging({role,email}),false);
  assert.equal(canManageMessaging({role:"ADMIN",email,requirePasswordChange:true}),false);
  assert.equal(canManageMessaging({role:"ADMIN",email}),true);
});

test("Consumo estándar, caché, búsqueda web y embeddings conservan fracciones de centavo",()=>{
  const reply=quoteUsage({usage:{input_tokens:1000,input_tokens_details:{cached_tokens:200},output_tokens:100},
    output:[{type:"web_search_call"}]},"gpt-6.3-astra","reply");
  assert.equal(reply.nanoUsd,20480000);
  assert.equal(quoteUsage({usage:{prompt_tokens:1}},"text-embedding-3-small","index").nanoUsd,20);
  assert.equal(quoteUsage({usage:{input_tokens:272001,output_tokens:0}},"gpt-6.3-astra","reply").nanoUsd,272001*16000);
  assert.equal(quoteUsage({},"gpt-6.3-astra","reply").nanoUsd,null);
  assert.equal(quoteUsage({usage:{input_tokens:2,output_tokens:1}},"desconocido","reply").nanoUsd,null);
  assert.equal(per(1,0),null);
  assert.equal(per(1,4),0.25);
  assert.equal(periodStart(1,new Date("2026-12-28T04:59:59Z")).toISOString(),"2026-12-27T05:00:00.000Z");
});
