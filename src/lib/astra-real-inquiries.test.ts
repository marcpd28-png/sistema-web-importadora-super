import test from "node:test";
import assert from "node:assert/strict";
import { currentBatch, verifiedText } from "./astra-dispatch";
import { defaults, type Evidence } from "./astra-policy";
import { messengerTurns } from "./astra-review";
import { batchDigest } from "./astra-conversation";
import { albumFiles, photoCandidates } from "./astra-visual-inquiry";
import { chooseText, resolutionText } from "./astra-sales-resolution";
import { inquiryDigest, normalizeRequest } from "./astra-sales-context";
import type { Turn } from "./whatsapp-draft";

const base: Evidence = { reason: "consulta", history: 0, products: [], writer: "catálogo", catalogRequested: true };
test("El catálogo tolera errores y explica la selección y el envío del pedido", async () => {
  for (const raw of [
    "Hola catalogo porfavor",
    "¿Qué productos ofrecen en su catálogo?",
    "Me pasas su catalago porfa",
  ]) {
    const body = await verifiedText(base, defaults, raw);
    assert.match(body ?? "", /https:\/\/tiendavirtualsuper.com\/catalogo/);
    assert.match(body ?? "", /Generar mi pedido[\s\S]*Enviar pedido/);
  }
  assert.equal(await verifiedText(base, defaults, "Quiero catálogo y necesito que me confirmen mi pago"), undefined);
});
test("Sin un pedido verificable, la confirmación dirige al catálogo sin cobrar", async () => {
  const text = await verifiedText(base, defaults, "Sí, confirmo mi pedido.");
  assert.match(text ?? "", /Enviar pedido y ver QR.*tiendavirtualsuper\.com\/catalogo/);
  assert.doesNotMatch(text ?? "", /S\/|pago confirmado|https:.*jpeg/i);
});
test("Cada imagen del álbum cambia la huella del lote", () => {
  const album = (ids: string[]) =>
    messengerTurns([
      {
        id: "1",
        messageType: "incoming",
        text: null,
        createdAt: new Date().toISOString(),
        contactInboxId: "1",
        deletedAt: null,
        sendError: null,
        attachments: ids.map((id) => ({ id, name: null, url: null, fileType: "image", mimeType: "image/jpeg" })),
      },
    ]);
  assert.notEqual(batchDigest(album(["2", "3"])), batchDigest(album(["2", "4"])));
});
type Entry = Parameters<typeof chooseText>[2][number];
const row = (code: string, name: string, category = "Audio") =>
  ({ code, id: code, name, category, stockUnits: 10, unitPrice: 45, isVisible: true }) as unknown as Entry;
const products = [
  row("AA101", "Parlante de auto L8"),
  row("BB213", "Parlante diseño carro CH-J843"),
  row("CA210", "Cámara para niños multimedia", "Cámaras infantiles"),
  row("AB333", "Panel LED Matrix 44X12CM"),
  row("AB334", "Panel LED Matrix 50X14CM"),
  row("BA240", "Sartén antiadherente SL-22"),
  row("OA321", "Alexa Echo Pop Kids"),
  row("OA322", "Alexa Echo Dot Kids Búho"),
  row("XX345", "GameStick X2 caja roja"),
  row("XX346", "GameStick X2 Ultra"),
  row("RR12", "Robot Emo1"),
  row("RR13", "Robot EMO2"),
];
test("Distingue forma de carro de equipo de auto y conserva la venta al por mayor", () => {
  const answer = (text: string, prior = "") => chooseText(normalizeRequest(text), normalizeRequest(prior), products, 3);
  assert.deepEqual(answer("Hola aún está disponible los carros parlante")?.groups[0].codes, ["BB213"]);
  assert.equal(answer("Parlantes para auto"), undefined);
  assert.equal(answer("Precio de la cámara digital para niños en color rosado")?.pink, true);
  const follow = answer("Me envía fotos de los modelos disponibles por favor", "Cámara de niña x mayor");
  assert.equal(follow?.photos, true);
  assert.equal(follow?.bulk, true);
  assert.deepEqual(follow?.groups[0].codes, ["CA210"]);
  assert.equal(answer("Me envía fotos"), undefined);
  assert.equal(answer("Este producto", "¿Prefieres el AB333 o AB334?"), undefined);
  assert.deepEqual(answer("Este producto", "Panel LED Matrix de 44 × 12 cm")?.groups[0].codes, ["AB333"]);
  assert.equal(answer("Cámara infantil y cuánto cuesta el envío a Arequipa"), undefined);
});
test("OCR une segmentos del modelo completo pero no confunde accesorios, tamaño ni sufijos",()=>{
  const obs={category:"other" as const,sku:"",model:"GP2888",noun:"masajeador"};
  const item=row("N2564","MASAJEADOR MANITO CERVICAL BLANCO GP-2888");
  assert.deepEqual(photoCandidates(obs,[item]).map(p=>p.code),["N2564"]);
  assert.deepEqual(photoCandidates(obs,[row("OTHER","MASAJEADOR GP-2888-A")]),[]);
  assert.deepEqual(photoCandidates(obs,[row("C1","FUNDA PARA MASAJEADOR GP-2888")]),[]);
  assert.deepEqual(photoCandidates({...obs,watts:[30]},[item]),[]);
  assert.deepEqual(photoCandidates(obs,[item,{...item,code:"OTRO"}]),[]);
});

test("Una coincidencia de familia no autoriza sustituir un modelo contradictorio", () => {
  const matches = (category: Parameters<typeof photoCandidates>[0]["category"], sku = "", model = "", noun = "") =>
    photoCandidates({ category, sku, model, noun }, products).map((p) => p.code);
  assert.deepEqual(matches("pan", "BA240", "SL-22"), ["BA240"]);
  assert.deepEqual(matches("pan", "BA240", "SL-23"), []);
  assert.deepEqual(matches("other", "BA240", "", "radio"), []);
  assert.deepEqual(matches("kids_sphere"), ["OA322"]);
  assert.deepEqual(matches("desktop_robot"), ["RR12", "RR13"]);
  assert.deepEqual(matches("red_stick", "", "X2"), ["XX345"]);
  assert.deepEqual(matches("unknown", "BA240"), []);
});
test("El álbum se invalida si cambia una imagen o si aparece una solicitud de pago", () => {
  const image: Turn = {
    id: "901",
    content: "El cliente compartió imágenes",
    direction: "INBOUND",
    senderType: "CUSTOMER",
    messageType: "TEXT",
    status: "sent",
    createdAt: new Date(8_000),
    media: { kind: "multiple", id: "", images: ["1", "2"] },
  };
  const latest: Turn = {
    ...image,
    id: "902",
    content: "De estos quiero el precio",
    media: undefined,
    createdAt: new Date(10_000),
  };
  const ev: Evidence = { ...base, resolution: { type: "products", visual: true, groups: [] } };
  const job = { channel: "MESSENGER", conversationId: "1", messageId: latest.id };
  const check = (batch: Turn[]) => currentBatch(job, batch, new Date(4000), ev, 6, 17_000);
  const turns = [latest, image];
  ev.batchDigest = inquiryDigest(turns, 6, ev);
  assert.equal(check(turns), latest.content);
  assert.equal(check([latest, { ...image, media: { kind: "multiple", id: "", images: ["1", "3"] } }]), undefined);
  const pay = [{ ...latest, content: "ya pagué revisa mi comprobante" }, image];
  ev.batchDigest = inquiryDigest(pay, 6, ev);
  assert.equal(check(pay), undefined);
  assert.equal(albumFiles([{ ...image, media: { id: "", kind: "multiple" } }]), null);
  assert.equal(albumFiles([{ ...image, media: { id: "", kind: "multiple", images: ["5", "5"] } }]), null);
  assert.equal(resolutionText(ev, [], defaults), undefined);
});
