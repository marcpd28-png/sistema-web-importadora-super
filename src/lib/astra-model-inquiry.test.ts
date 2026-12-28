import assert from "node:assert/strict";
import test from "node:test";
import { channels, defaults, type AstraChannel } from "./astra-policy";
import { refreshResolution, resolveSales } from "./astra-sales-resolution";
import { photoCandidates, type Observation } from "./astra-visual-inquiry";
import { webBrowseSubject } from "./astra-catalog-search";
import { resolveGalleryScope } from "./web-gallery-scope";
import { catalogPhotoUrls } from "./telegram-product-image";
import { mapAssistantProduct } from "./shop-assistant";
import { normalizeRequest } from "./astra-sales-context";
import { deliveryPhotos } from "./astra-product-delivery";
import { modelInquiry } from "./astra-model-inquiry";
import { prisma } from "./prisma";
import type { Turn } from "./whatsapp-draft";

function item(code: string, name: string, category: string, price: number, stock: number, specs = "") {
  return {
    id: code, code, slug: code.toLowerCase(), name: "(" + code + ") " + name, category,
    technicalSpecs: specs, brand: null, description: null, externalCode: null, stockUnits: stock,
    isVisible: stock > 0, unitPrice: price, wholesalePrice: price - 24, wholesaleMinQty: 3,
    unitsPerBox: null, boxPrice: null, localImageUrl: "/uploads/products/erp-" + code.toLowerCase() + "-abc123de.webp",
  };
}
const cameras = "Cámaras y grabadores de seguridad";
const camera = item("O802", "H9C 3K 5+5 MP EZVIZ DOBLE LENTE EXTERIOR", cameras, 269, 4,
  "**Marca:** EZVIZ\n- **Incluye:** Cámara H9c, adaptador de corriente");
const other = item("O810", "H9C 2K 3+3 MP EZVIZ DOBLE LENTE EXTERIOR", cameras, 255, 1,
  "- **Marca:** EZVIZ\n- **Modelo:** H9c 2K");
const scooter = item("O1009", "SCOOTER ELECTRICO XIAOMI 6 ULTRA GL", "Movilidad eléctrica", 3199, 1,
  "**Marca:** Xiaomi\n**Modelo:** Electric Scooter 6 Ultra\n**Tipo de producto:** Scooter eléctrico");
const charger = item("O220", "DADO BASEUS SUPER SI PRO QUICK CHARGER C+U 30W CCSUPP-D01", "Cargadores", 85, 1);
const catalog = [charger, other, item("O986", "SCOOTER ELECTRICO XIAOMI 6 PRO GL", scooter.category, 2399, 4),
  item("O985", "SCOOTER ELECTRICO XIAOMI 6 MAX GL", scooter.category, 2599, 1),
  item("X1", "CARGADOR PARA SCOOTER XIAOMI 6 ULTRA", scooter.category, 55, 2),
  item("X2", "SOPORTE PARA CAMARA EZVIZ H9C 3K", cameras, 35, 2),
  item("X3", "GRABADOR EZVIZ H9C 3K", cameras, 79, 2),
  item("X4", "PROYECTOR ACME HY300 PRO", "Proyectores", 150, 8), scooter, camera];
const cameraQuery = "Cotizar la cámara ezviz H9c 3k";
const scooterQuery = "Scooters xiomi 6 ultra";
const ask = "¿Qué producto y cuántas unidades necesitas? Así puedo revisar el precio que te corresponde.";
const generic = "¿Buscas un producto, quieres cotizar o necesitas ayuda con el envío?";
const label = "Para cotizar 1 unidades, ¿me confirmas el código exacto o me compartes una foto?";
const photo: Observation = { category: "other", noun: "cámara", sku: "", model: "H9c 3K" };

function card(row: typeof camera) {
  return { ...mapAssistantProduct(row, "S/"), catalogPhotos: catalogPhotoUrls(row.code, row) };
}
function thread(...messages: string[]): Turn[] {
  return messages.map((content, i) => ({
    id: String(i), content, direction: i % 2 ? "OUTBOUND" : "INBOUND",
    senderType: i % 2 ? "BOT" : "CUSTOMER", messageType: "TEXT", status: "sent", astraReply: !!(i % 2),
    ...(content === "Foto de producto" ? { media: { kind: "image" as const, id: "imagen" } } : {}),
    createdAt: new Date(Date.now() - i * 1000),
  }));
}
function answer(turns: Turn[], rows = catalog, channel: AstraChannel = "WEB", obs = photo, policy = defaults) {
  return resolveSales(channel, "prueba", turns, policy, {
    identities: async () => rows,
    currentOptions: async refs => refs.map(ref => card(rows.find(r => r.id === ref.id)!)),
    observePhoto: async () => obs,
  });
}

test("Una respuesta breve nunca abre la galería de un artículo cuyo nombre contiene SI", () => {
  for (const raw of ["Si", "Sí", "Sí, por favor", "sí gracias", "no", "ok", "dale", "claro", "1 unidad"]) {
    assert.equal(webBrowseSubject(raw), undefined, raw);
    assert.equal(resolveGalleryScope(raw, catalog, new Set(["si"])), undefined, raw);
  }
  assert.equal(resolveGalleryScope("LG", catalog, new Set(["lg"])), "marca|lg|");
  assert.equal(resolveGalleryScope("Baseus", catalog, new Set()), "marca|baseus|");
});
for (const channel of channels) {
  test(channel + " cotiza el modelo exacto y conserva cantidad, precio y foto", async () => {
    const first = await answer(thread(cameraQuery), catalog, channel);
    assert.deepEqual(first?.evidence.products.map(p => p.code), ["O802"]);
    for (const query of ["¿Tienen cámara EZVIZ H9C de 3 K?", "Cotizar cámara O802"]) {
      const match = await answer(thread(query), catalog, channel);
      assert.deepEqual(match?.evidence.products.map(p => p.code), ["O802"], query);
    }
    assert.match(first!.text, /H9C 3K.*269\.00/i);
    assert.ok(first!.evidence.products[0].photo);
    for (const question of [ask, first!.text]) {
      const next = await answer(thread("1 unidad", question, cameraQuery), catalog, channel);
      assert.match(next?.text ?? "", /O802.*1 unidad .*Total S\/ 269\.00/);
      assert.doesNotMatch(next!.text, /1 unidades|foto|código exacto/);
      assert.equal(await refreshResolution(next!.evidence, defaults, async () => []), undefined);
    }
    assert.match((await answer(thread("Cotizar 3 unidades de la cámara ezviz H9c 3k"), catalog, channel))?.text ?? "",
      /3 unidades.*245\.00.*735\.00/);
    assert.match((await answer(thread("1", ask, cameraQuery), catalog, channel))?.text ?? "", /O802.*1 unidad .*269\.00/);
  });
  test(channel + " conserva familia, número y versión aunque haya un error en la marca", async () => {
    assert.equal(normalizeRequest(scooterQuery), "scooters xiomi 6 ultra");
    for (const turns of [thread(scooterQuery), thread("Si", generic, scooterQuery, "Atendemos de lunes a sábado", "Horario de atención")]) {
      const result = await answer(turns, catalog, channel);
      assert.deepEqual(result?.evidence.products.map(p => p.code), ["O1009"]);
      assert.match(result!.text, /6 ultra.*3199\.00/i);
      assert.doesNotMatch(result!.text, /O220|pedido confirmado|Total/i);
    }
  });
}
test("Un modelo abreviado conserva su familia y la variante impresa en una foto", async () => {
  assert.deepEqual(photoCandidates(photo, catalog).map(p => p.code), ["O802"]);
  assert.deepEqual(photoCandidates({ ...photo, sku: "O810" }, catalog), []);
  const messages = thread("Foto de producto", label, "1 unidad", ask, cameraQuery);
  messages[0].createdAt = new Date(+messages[4].createdAt + 13 * 60_000);
  const result = await answer(messages, catalog, "WEB", { ...photo, model: "H9c" });
  assert.match(result?.text ?? "", /O802.*1 unidad .*269\.00/);
  for (const conflicting of [{ ...photo, sku: "O810" }, { ...photo, model: "H9c 2K" }, { ...photo, noun: "cargador" }, { ...photo, noun: "casco" }]) {
    const conflict = await answer(messages, catalog, "WEB", conflicting);
    assert.equal(conflict?.evidence.products.length ?? 0, 0);
  }
});
test("La versión elegida debe ser única en la última oferta y seguir coincidiendo con la ficha", async () => {
  const query = "Cotizar cámara EZVIZ H9C";
  const choices = await answer(thread(query));
  assert.ok(choices);
  const pick = await answer(thread("La de 3K", choices.text, query));
  assert.deepEqual(pick?.evidence.products.map(p => p.code), ["O802"]);
  assert.match((await answer(thread("2K", choices.text, query)))?.text ?? "", /O810.*255\.00/);
  assert.equal((await answer(thread("La de 4k", choices.text, query)))?.evidence.products.length ?? 0, 0);
  const renamed = { ...camera, name: camera.name.replace("3K", "2K") };
  const changed = await answer(thread("3K", choices.text, query), [renamed, other]);
  assert.equal(changed?.evidence.products.length ?? 0, 0);
  const ambiguous = choices.text.replace("2K", "3K");
  assert.equal((await answer(thread("La de 3k", ambiguous, query)))?.evidence.products.length ?? 0, 0);
});
test("Retoma la cotización después de un horario sin cruzar productos, asesores, pagos ni el límite de historial", async () => {
  const interrupted = (reply: string) => thread(reply, "Atendemos de lunes a sábado de 8 a 7.", "Horario de atención",
    "¡Con gusto!", "Gracias", ask, cameraQuery);
  assert.match((await answer(interrupted("Una unidad")))?.text ?? "", /O802.*1 unidad .*269\.00/);
  assert.match((await answer(interrupted("¿Y el precio?")))?.text ?? "", /O802.*269\.00/);
  for (const content of [scooterQuery, "Ya pagué", "Olvida eso", "Si"]) {
    const turns = interrupted("1 unidad");
    turns[2].content = content;
    assert.equal((await answer(turns))?.evidence.products.length ?? 0, 0, content);
  }
  const manual = interrupted("1 unidad");
  manual[1].astraReply = false;
  assert.equal((await answer(manual))?.evidence.products.length ?? 0, 0);
  assert.equal((await answer(interrupted("1 unidad"), catalog, "WEB", photo, { ...defaults, history: 4 }))?.evidence.products.length ?? 0, 0);
  assert.equal((await answer(interrupted("Sí")))?.evidence.products.length ?? 0, 0);
});
test("Reconoce otras familias, pregunta por la variante y descarta referencias incompletas", async () => {
  assert.match((await answer(thread("Cotizar O802")))?.text ?? "", /O802.*269\.00/);
  assert.equal(modelInquiry("Cotiza una unidad de la cámara EZVIZ H9C 3K")?.quantity, 1);
  assert.equal(modelInquiry("Cotiza -1 unidad de la cámara EZVIZ H9C 3K"), undefined);
  assert.match((await answer(thread("Cotízame el proyector acme HY300 pro")))?.text ?? "", /X4/);
  const choices = await answer(thread("Cotizar cámara EZVIZ H9C"));
  assert.deepEqual(choices?.evidence.products.map(p => p.code).sort(), ["O802", "O810"]);
  assert.doesNotMatch(choices!.text, /Total|agotado/);
  for (const raw of ["Cotizar cámara EZVIZ H9C 4K", "Scooter Xiaomi 60 Ultra", "Scooter Xiaomi 6 Otro",
    "Garantía de la cámara EZVIZ H9C 3K", "No quiero el scooter Xiaomi 6 Ultra", "Si", "1 unidad"]) {
    const out = await answer(thread(raw));
    assert.equal(out?.evidence.products.length ?? 0, 0, raw);
    assert.doesNotMatch(out?.text ?? "", /agotado|S\//, raw);
  }
  for (const change of [{ astraReply: false }, { status: "failed" }, { createdAt: new Date(Date.now() - 20 * 60_000) }]) {
    const turns = thread("Si", generic, scooterQuery);
    Object.assign(turns[1], change);
    assert.equal((await answer(turns))?.evidence.products.length ?? 0, 0);
  }
  assert.equal(await answer(thread("Si", generic, scooterQuery), catalog, "WEB", photo, { ...defaults, history: 0 }), undefined);
});
test("Un artículo agotado y oculto admite una alternativa verificada, uno oculto con stock no se anuncia agotado", async t => {
  const soldOut = { ...camera, isVisible: false, stockUnits: 0 };
  const recorder = item("REC9", "GRABADOR EZVIZ DOBLE LENTE EXTERIOR", cameras, 95, 4);
  const rows = [...catalog.filter(p => p !== camera), soldOut, recorder];
  const partial = await answer(thread("Cotizar cámara EZVIZ H9C"), rows);
  assert.match(partial?.text ?? "", /versión/);
  assert.doesNotMatch(partial!.text, /agotado|S\//);
  const variant = await answer(thread("La de 3K", partial!.text, "Cotizar cámara EZVIZ H9C"), rows);
  assert.match(variant?.text ?? "", /H9C 3K.*agotado/);
  assert.deepEqual(variant?.evidence.products.map(p => p.code), ["O810"]);
  const out = await answer(thread(cameraQuery), rows);
  assert.match(out?.text ?? "", /H9C 3K.*agotado[\s\S]*alternativa.*H9C 2K.*255\.00/i);
  assert.deepEqual(out!.evidence.products.map(p => p.code), ["O810"]);
  assert.doesNotMatch(out!.text, /269\.00/);
  const photos = await deliveryPhotos(out!.evidence, defaults, cameraQuery, out!.text, async () => [card(other)],
    async () => { throw Error("No se debe adjuntar la foto de un producto oculto a la cotización"); });
  assert.deepEqual(photos.map(p => p.code), ["O810"]);
  const find = prisma.product.findMany;
  t.after(() => { prisma.product.findMany = find; });
  prisma.product.findMany = (async () => [camera]) as unknown as typeof find;
  assert.equal(await refreshResolution(out!.evidence, defaults, async () => [card(other)]), undefined);
  const hidden = await answer(thread(cameraQuery), [{ ...camera, isVisible: false }]);
  assert.doesNotMatch(hidden?.text ?? "", /agotado|269\.00/);
});
