import test from "node:test";
import assert from "node:assert/strict";
import { monthInLima, serviceReceipt, summarizeUsage, usageRange, usageSender, whatsappBotPaused } from "./ycloud-usage";
import type { Prisma } from "@prisma/client";

const sender = "+15550001111";
test("el panel recupera la línea del saldo inicial sin configurar el remitente de envíos", () => {
  const baseline = sender + "|2026-12-17T21:17:00Z|21";
  assert.equal(usageSender(undefined, baseline), sender);
  assert.equal(usageSender("+15550002222", baseline), "+15550002222");
  assert.equal(usageSender("", sender + "|sin fecha|21"), "");
  assert.equal(usageSender("", sender), "");
  assert.equal(usageSender(undefined, undefined), "");
});

const receipt = (overrides = {}) => serviceReceipt({
  type: "whatsapp.message.updated",
  whatsappMessage: {
    from: sender, id: "1", type: "text", status: "delivered", deliverTime: "2026-12-15T11:24:00.000Z",
    pricingCategory: "service", pricingType: "free_customer_service", ...overrides,
  },
}, sender);

test("solo computa entregas de servicio en la línea configurada", () => {
  assert.equal(receipt()?.pricing, "free");
  assert.equal(receipt({ status: "read" })?.id, receipt()?.id);
  assert.equal(receipt({ pricingType: "regular" })?.pricing, "paid");
  for (const status of ["accepted", "sent", "failed"]) assert.equal(receipt({ status }), null);
  for (const props of [{ type: "reaction" }, { type: "template" }, { pricingType: "free_entry_point" },
    { pricingCategory: "marketing" }, { pricingCategory: "utility" }, { pricingCategory: "referral_conversion" }]) {
    assert.equal(receipt(props)?.pricing, "excluded");
  }
  assert.equal(receipt({ from: "+15550002222" }), null);
  assert.equal(serviceReceipt({ type: "whatsapp.inbound_message.received" }, sender), null);
});

test("cambia de mes a medianoche en Lima y no arrastra el consumo inicial", () => {
  const base = sender + "|2026-12-17T21:00:00Z|21";
  const last = new Date("2027-01-01T04:59:59.999Z");
  const next = new Date("2027-01-01T05:00:00.000Z");
  assert.equal(usageRange(sender, last, base).initial, 21);
  assert.equal(usageRange(sender, next, base).initial, 0);
  assert.equal(usageRange("+15550003333", last, base).initial, 0);
  assert.equal(monthInLima(last).end.getTime(), monthInLima(next).start.getTime());
  assert.equal(usageRange(sender, last, base).start.toISOString(), "2026-12-17T21:00:00.000Z");
});

test("avisa al agotar el cupo sin mostrar saldos negativos", () => {
  assert.equal(summarizeUsage(21, {}).remaining, 979);
  assert.equal(summarizeUsage(21, { free: 978, excluded: 42 }).remaining, 1);
  assert.equal(summarizeUsage(21, { free: 979 }).remaining, 0);
  assert.equal(summarizeUsage(0, { free: 1200 }).used, 1000);
  assert.equal(summarizeUsage(0, { paid: 1 }).remaining, 0);
});

test("el bot se pausa si la última plaza está reservada y se reanuda si falla antes de entregar", async () => {
  let reserved = 0;
  const db = {
    whatsAppDelivery: { groupBy: async () => [{ pricing: "free", _count: 999 }] },
    chatMessage: { count: async () => reserved },
  } as unknown as Prisma.TransactionClient;
  assert.equal(await whatsappBotPaused(db, sender), false);
  reserved = 1;
  assert.equal(await whatsappBotPaused(db, sender), true);
  reserved = 0;
  assert.equal(await whatsappBotPaused(db, sender), false);
});
