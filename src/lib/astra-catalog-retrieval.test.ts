import test from "node:test";
import assert from "node:assert/strict";
import { defaults } from "./astra-policy";
import { resolveCatalog, needsInterpretation, shortlist } from "./astra-catalog-retrieval";
import type { CatalogIdentity } from "./catalog-query";
import type { ShopAssistantProductCard } from "./shop-assistant-types";

function item(code: string, name: string, category: string | null, sold = false): CatalogIdentity {
  return { code, id: "fixture-" + code, name, category, externalCode: null, brand: null, description: "",
    isVisible: !sold, stockUnits: sold ? 0 : 6, unitPrice: sold ? 1000 : 55 };
}
const inventory = [
  item("M10", "Rastreador Bluetooth para llaves", "Localizadores"),
  item("C30", "Cargador portátil", "Baterías"),
  item("U25", "Proyector HY300", null),
  item("G10", "Rastreador G10", "Localizadores", true),
  item("D24", "Auriculares inalámbricos", "Audífonos"),
];
const base = { text: "¿Qué modelo?", meta: { intent: "clarification" } };
function setup(category: string | null, codes: string[], intent = "family", kind = "options", terms = ["dispositivo"], galleryQuery = "") {
  const log: { input: { candidates?: { code: string; price: number | null }[]; history: unknown[] } }[] = [];
  const services = {
    identities: async () => inventory,
    refresh: async (rows: CatalogIdentity[]) => rows.map(row => ({
      ...row, slug: row.id, unitPrice: "S/ 55.00", unitPriceValue: 55, imageUrl: null, imageAlt: null,
      wholesalePrice: null, wholesalePriceValue: null, wholesaleMinQty: 3, unitsPerBox: null, availabilityLabel: "Disponible",
    } satisfies ShopAssistantProductCard)),
    http: async (_url: string | URL | Request, opts?: RequestInit) => {
      const body = JSON.parse(String(opts?.body));
      assert.equal(body.store, false);
      const data = JSON.parse(body.input);
      log.push({ input: data });
      const response = data.categories
        ? { intent, confidence: .97, category: data.categories.findIndex((c: string[]) => c[1] === category), terms, galleryQuery }
        : { kind, confidence: .95, picks: codes.map(code => data.candidates.findIndex((p: { code: string }) => p.code === code)) };
      return Response.json({ status: "completed", output_text: JSON.stringify(response) });
    },
  };
  return { services, log };
}

test("a use case can recover products across unrelated families, including a missing ERP category", async () => {
  for (const [message, category, code, term] of [
    ["Para no perder mis llaves", "Localizadores", "M10", "rastreador"],
    ["Carga sin enchufes", "Baterías", "C30", "cargador"],
    ["Escuchar canciones sin cables", "Audífonos", "D24", "auriculares"],
    ["Para ver películas sobre la pared", null, "U25", "proyector"],
  ] as const) {
    const { services, log } = setup(category, [code], "family", "options", [term]);
    const output = await resolveCatalog(message, base, defaults, [], services);
    assert.equal(log.length, 2);
    assert.equal(output?.facts.products?.[0].code, code);
    assert.match(output!.facts.text, /S\/ 55.00.*6 unidades/);
    assert.equal(output?.facts.contextProductCode, null);
    assert.doesNotMatch(output!.facts.text, /1000/);
  }
});

test("a code that has no stock can offer a same-use alternative, never its hidden price", async () => {
  const { services, log } = setup("Localizadores", ["M10"], "model", "alternatives");
  const output = await resolveCatalog("Busco G10 para llaves", base, defaults, [], services);
  assert.match(output!.facts.text, /alternativa/i);
  assert.equal(output!.facts.contextProductCode, null);
  assert.equal(log[1].input.candidates?.find(c => c.code === "G10")?.price, null);
  assert.deepEqual(output?.facts.products?.map(p => p.code), ["M10"]);
});

test("a precise model number is not excluded and a candidate cannot be substituted by a different SKU", async () => {
  const { services } = setup(null, ["U25"], "model", "exact", ["proyector"]);
  assert.equal((await resolveCatalog("Me interesa HY300", base, defaults, [], services))?.facts.contextProductCode, "U25");
  const wrong = setup("Baterías", ["C30"], "model", "exact");
  assert.equal(await resolveCatalog("Busco el M10", base, defaults, [], wrong.services), null);
});

test("abstain on invented or repeated indices, ambiguous uses, unsupported prices or a fresh stock change", async () => {
  for (const codes of [["G10"], ["M10", "M10"], ["unknown"], []]) {
    const { services } = setup("Localizadores", codes);
    const result = await resolveCatalog("No perder llaves", base, defaults, [], services);
    assert.equal(result?.facts.products, undefined);
    assert.doesNotMatch(result?.facts.text || "", /S\//);
  }
  const { services, log } = setup("Localizadores", ["M10"]);
  services.refresh = async () => [];
  const result = await resolveCatalog("No perder llaves", base, { ...defaults, history: 0 },
    [{ role: "user", text: "old" }], services);
  assert.equal(result?.facts.products, undefined);
  assert.equal(log[1].input.history.length, 0);
  const ambiguous = setup("Localizadores", ["M10"], "unclear");
  assert.equal((await resolveCatalog("GPS para alguien", base, defaults, [], ambiguous.services))?.facts.products, undefined);
  assert.equal(ambiguous.log.length, 1);
});

test("no semantic lookup for protected turns, verified products, disabled settings or adviser handoff", () => {
  for (const reply of ["Sí, por favor", "1 unidad", "Dale", "Gracias"]) {
    assert.equal(needsInterpretation(reply, base, defaults), false, reply);
  }
  assert.ok(!needsInterpretation("Ya pagué el G10", base, defaults));
  assert.ok(!needsInterpretation("Para escuchar música", base, { ...defaults, interpretNames: false }));
  assert.ok(!needsInterpretation("M10", { ...base, products: [{} as ShopAssistantProductCard] }, defaults));
  assert.ok(!needsInterpretation("ayuda", { ...base, meta: { ...base.meta, requiresAdvisor: true } }, defaults));
});

test("El intérprete conserva el tema dentro del historial configurado y corta al cambiar de asunto", async () => {
  const { services, log } = setup("Localizadores", ["M10"], "family", "options", ["rastreador"]);
  const recent = [
    { role: "user" as const, text: "Mi correo anterior es ejemplo@example.org" },
    { role: "user" as const, text: "Para no perder mis llaves" },
    { role: "assistant" as const, text: "¿Dónde las usas?" },
    { role: "user" as const, text: "En casa" },
    { role: "assistant" as const, text: "¿Qué tamaño prefieres?" },
    { role: "user" as const, text: "Pequeño" },
  ];
  await resolveCatalog("Que sea por Bluetooth", base, defaults, recent, services);
  assert.equal(log.length, 2);
  for (const {input} of log) assert.deepEqual(input.history, recent.slice(1));
  await resolveCatalog("Que sea por Bluetooth", base, { ...defaults, history: 2 }, recent, services);
  assert.deepEqual(log[2].input.history, recent.slice(-2));
  await resolveCatalog("Otra cosa, busco un rastreador", base, defaults, recent, services);
  assert.deepEqual(log[4].input.history, []);
  const long = Array.from({ length: 12 }, (_, i) => ({role: "user" as const, text: String(i) + "a".repeat(210)}));
  await resolveCatalog("Que sea por Bluetooth", base, defaults, long, services);
  assert.deepEqual(log[6].input.history, long.slice(-4));
});

test("Una sugerencia de IA no puede cambiar de modelo, versión ni familia aunque indique confianza alta", async () => {
  const cameras = "Cámaras y grabadores de seguridad";
  const products = [
    item("O802", "H9C 3K 5+5 MP EZVIZ DOBLE LENTE EXTERIOR", cameras),
    item("O810", "H9C 2K 3+3 MP EZVIZ DOBLE LENTE EXTERIOR", cameras),
    item("O1009", "SCOOTER ELECTRICO XIAOMI 6 ULTRA GL", "Movilidad"),
    item("C31", "CARGADOR PARA SCOOTER XIAOMI 6 ULTRA", "Movilidad"),
  ];
  const follow = setup(cameras, ["O810"], "family", "options");
  follow.services.identities = async () => products;
  assert.equal(await resolveCatalog("La de 3k", base, defaults,
    [{ role: "user", text: "Cámara EZVIZ H9C" }], follow.services), null);
  for (const [message, category, correct, wrong] of [
    ["Cotizar la cámara EZVIZ H9C 3K", cameras, "O802", "O810"],
    ["Scooters xiomi 6 ultra", "Movilidad", "O1009", "C31"],
  ]) {
    for (const kind of ["exact", "options", "alternatives"]) {
      const wrongPick = setup(category, [wrong], "model", kind);
      wrongPick.services.identities = async () => products;
      const answer = await resolveCatalog(message, base, defaults, [], wrongPick.services);
      assert.equal(answer, null, kind + " " + wrong);
    }
    const good = setup(category, [correct], "model", "exact");
    good.services.identities = async () => products;
    const result = await resolveCatalog(message, base, defaults, [], good.services);
    assert.equal(result?.facts.contextProductCode, correct);
    const stale = setup(category, [correct], "model", "exact");
    stale.services.identities = async () => products;
    const read = stale.services.refresh;
    stale.services.refresh = async rows => (await read(rows)).map(card => ({ ...card, name: "Cargador genérico" }));
    assert.equal(await resolveCatalog(message, base, defaults, [], stale.services), null);
  }
});

test("a large catalog never sends more than 36 candidates and retains direct identifiers", () => {
  const rows = Array.from({ length: 1000 }, (_, i) => item("ABC" + i, "Artículo " + i, "Audio"));
  const matches = shortlist(rows, { intent: "model", category: "Audio", confidence: .9, terms: ["audio"] }, "ABC999");
  assert.ok(matches.length <= 36);
  assert.equal(matches[0]?.code, "ABC999");
});

test("a confirmed family alias can expand beyond the candidate limit but cannot discard an explicit constraint", async () => {
  const { services } = setup("Localizadores", ["M10"], "family", "options", ["rastreador"], "rastreadores");
  services.identities = async () => [...inventory, ...Array.from({ length: 39 }, (_, i) =>
    item("R" + i, "Rastreador bluetooth", "Localizadores"))];
  const all = await resolveCatalog("busco localizadores", base, defaults, [], services);
  assert.ok(all?.facts.catalogGallery);
  assert.equal(all.facts.products?.length, 40);
  const specific = await resolveCatalog("busco localizadores M10", base, defaults, [], services);
  assert.ok(!specific?.facts.catalogGallery);
  const disabled = await resolveCatalog("busco localizadores", base, { ...defaults, allProductPhotos: false }, [], services);
  assert.ok(!disabled?.facts.catalogGallery);
});
