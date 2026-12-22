import test from "node:test";
import assert from "node:assert/strict";
import { offerNotice, matchPublication } from "./astra-publication";
import { reviewedArtwork } from "./astra-catalog-evidence";
import { validPackage } from "./astra-package";
import { currentBatch, verifiedText } from "./astra-dispatch";
import { defaults } from "./astra-policy";
import { batchDigest } from "./astra-conversation";
import type { Turn } from "./whatsapp-draft";
test("La tarifa del anuncio necesita fecha, precio vigente y stock para el mínimo", () => {
  const now = Date.parse("2026-12-19T04:59:59Z");
  const offer = { price: 65, minUnits: 3, start: "2026-12-01", end: "2026-12-18" };
  const card = { stockUnits: 3, wholesaleMinQty: 3, wholesalePriceValue: 65, unitPriceValue: 80 };
  assert.match(offerNotice(offer, now, card), /S\/ 65.00/);
  for (const [time, data] of [
    [now + 1000, card],
    [now, { ...card, stockUnits: 2 }],
    [now, { ...card, wholesalePriceValue: 80 }],
  ] as const)
    assert.doesNotMatch(offerNotice(offer, time, data), /65/);
  const ad = {
    code: "N52",
    sourceUrl: "https://www.tiktok.com/@tienda/video/1234567890123456789",
    searchTerms: ["Cargador 6 en 1"],
    offer,
  };
  assert.equal(matchPublication([ad], [], "Cargador 6 en 1 de TikTok")?.offer, offer);
  assert.equal(matchPublication([ad], [], "Cargador 6 en 1 de Facebook"), undefined);
  assert.equal(matchPublication([ad, { ...ad, code: "N53" }], [], "Cargador 6 en 1 de TikTok"), undefined);
});
test("La revisión solo vale para la presentación y el modelo originales", () => {
  const art = { code: "N88", name: "Consola M8", localImageUrl: "/uploads/products/erp-n88-ac5a04f80643.webp" };
  assert.equal(reviewedArtwork(art)?.packaging, "verde");
  assert.equal(reviewedArtwork({ ...art, name: "Consola M9" }), undefined);
  assert.equal(reviewedArtwork({ ...art, localImageUrl: "/uploads/products/erp-n88-999.webp" }), undefined);
});
test("Solo ofrece la caja si es una tarifa mejor y consistente", () => {
  const tier = { unitsPerBox: 12, boxPrice: 660, unitPrice: 70, wholesalePrice: 65, wholesaleMinQty: 3 };
  assert.deepEqual(validPackage(tier), { count: 12, cents: 66000 });
  for (const price of [0, 55, 780, 840]) assert.equal(validPackage({ ...tier, boxPrice: price }), undefined);
});
test("La entrega excluye lotes antiguos, derivaciones, comprobantes y WhatsApp sin permiso de ventas", async () => {
  const turn: Turn = {
    id: "105",
    content: "Catálogo",
    senderType: "CUSTOMER",
    direction: "INBOUND",
    status: "sent",
    createdAt: new Date(10000),
    messageType: "TEXT",
  };
  const job = { channel: "WEB", messageId: turn.id, conversationId: "88" };
  const base = { history: 0, products: [], writer: "a", reason: "b", catalogRequested: true };
  const check = (turns: Turn[], channel = "WEB", salesSince?:Date) =>
    currentBatch(
      { ...job, channel },
      turns,
      new Date(5000),
      { ...base, batchDigest: batchDigest([...turns].reverse()) },
      6,
      16000,
      salesSince,
    );
  assert.equal(check([turn], "MESSENGER"), "Catálogo");
  assert.equal(check([turn], "WHATSAPP"), undefined);
  assert.equal(check([turn], "WHATSAPP", new Date(9000)), "Catálogo");
  assert.equal(check([turn], "WHATSAPP", new Date(11000)), undefined);
  assert.equal(check([{...turn,content:"Ya pagué por Yape"}], "WHATSAPP", new Date(9000)), undefined);
  assert.equal(check([turn, { ...turn, id: "104", createdAt: new Date(4500) }]), undefined);
  for (const content of [
    "Quiero una asesora",
    "Ya pagué",
    "mi pedido",
    "mi comprobante",
    "reembolso",
    "confirmar el pago 90564654",
  ])
    assert.equal(check([{ ...turn, content }]), undefined);
  assert.match((await verifiedText(base, defaults, "Hola"))!, /^¡Hola! Soy Superbot de Importaciones Super\./);
  assert.match((await verifiedText(base, defaults, "Hola catálogo por favor"))!, /Enviar pedido/);
  assert.equal(await verifiedText(base, defaults, "catálogo y reclamo"), undefined);
  assert.equal(await verifiedText({ ...base, medium: "image" }, defaults, "Catálogo"), undefined);
});
