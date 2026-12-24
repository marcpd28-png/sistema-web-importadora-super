import { test } from "node:test";
import assert from "node:assert/strict";
import { chatOrderCode, chatOrderHeading, chatOrderReferences, formatChatOrder } from "./chat-order-code";
import { orderConfirmation } from "./astra-chat-cart";
import { confirmation } from "./astra-payment-sheet";
import { paymentNotice } from "./astra-wallet";

test("Numeración correlativa y referencias de pedidos anteriores", () => {
  assert.deepEqual([1,9,10,99,100,999,1000,12345].map(formatChatOrder),
    ["P001","P009","P010","P099","P100","P999","P1000","P12345"]);
  for(const code of ["P001","P1000","P1234567890","P-12A4567890"]) {
    assert.ok(chatOrderCode.test(code));
    assert.equal(chatOrderHeading.exec("Pedido "+code+"\nDetalle")?.[1],code);
    assert.equal(orderConfirmation("Confirmo mi pedido "+code)?.[1],code);
    assert.equal(confirmation("Confirmo mi pedido "+code.toLowerCase())?.number,code);
    assert.equal(paymentNotice("Ya pagué por Yape "+code.toLowerCase())?.number,code);
  }
  for(const value of ["P000","P00","P0001","P01","P-001","P001X","XP001","P012345"]) {
    assert.ok(!chatOrderCode.test(value));
    assert.deepEqual(chatOrderReferences("Pedido "+value),[]);
  }
  assert.deepEqual(chatOrderReferences("P001, p001, P1234 y P-12A4567890"),["P001","P1234","P-12A4567890"]);
});
