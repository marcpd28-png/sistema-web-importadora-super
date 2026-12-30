import {test} from "node:test";
import assert from "node:assert/strict";
import {paymentEvidence} from "./payment-evidence";
import {parseOrdersFilter,ordersHref} from "../app/admin/orders/filters";

test("El medio requiere un archivo legible, incluso si el cliente indica Yape",()=>{
  const detect=(reportedMethod:string|null,...files:(string|null)[])=>paymentEvidence({reportedMethod,proofs:files.map(detectedMethod=>({detectedMethod,receiptDetails:detectedMethod?{amountCents:1200,operation:"123456",store:true,bank:null,date:null,time:null}:null}))});
  assert.equal(detect(null,null,"Yape").key,"yape");
  assert.equal(detect("Plin").key,"unknown");
  assert.equal(detect("Yape",null).key,"unknown");
  assert.equal(paymentEvidence({reportedMethod:"Yape",proofs:[{detectedMethod:"Yape"}]}).key,"unknown");
  assert.equal(detect("BBVA","Yape").key,"yape");
  assert.equal(detect("BCP").key,"unknown");
  assert.equal(detect("Depósito","Depósito").detail,"Cliente y comprobante");
  assert.equal(detect("Transferencia","Plin").key,"conflict");
  assert.equal(detect(null,"Yape","Plin").key,"conflict");
  assert.equal(detect(null).key,"unknown");
});
test("Los filtros de abonos sobreviven a la navegación",()=>{
  const params={status:"REVIEW",method:"deposit",proof:"with",page:"2"};
  assert.equal(ordersHref(parseOrdersFilter(params)),"/admin/orders?status=REVIEW&proof=with&method=deposit&page=2");
  assert.equal(parseOrdersFilter({...params,method:"constructor"}).method,undefined);
  assert.equal(parseOrdersFilter({...params,status:"PAID"}).method,undefined);
  const search = parseOrdersFilter({...params,management:"managed",q:"  P015  "});
  assert.equal(ordersHref(search),"/admin/orders?status=REVIEW&proof=with&method=deposit&q=P015&management=managed&page=2");
  assert.equal(ordersHref(search,undefined,true),"/asesor/abonos?proof=with&method=deposit&q=P015&page=2");
  assert.equal(parseOrdersFilter({...params,management:"managed",incomplete:"1"}).management,undefined);
});
