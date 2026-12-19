import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { matchSimulatorProductImage, rankImageTextCandidates } from "./super-bot-simulator-image-match";
import { mapAssistantProduct, type AssistantProductRecord } from "./shop-assistant";
import { createSuperBotService } from "./super-bot";

const product: AssistantProductRecord = { id: "correct", code: "N1234", slug: "camara-n1234", name: "Cámara HOCO D11", description: "Cámara para vehículo", brand: "HOCO", category: "Cámaras", technicalSpecs: "Resolución: 1080p\nConector: USB-C", specifications: [{ name: "Resolución", value: "1080p" }], unitPrice: 100, wholesalePrice: 80, wholesaleMinQty: 3, boxPrice: 750, unitsPerBox: 10, stockUnits: 8, isVisible: true, localImageUrl: "/uploads/products/camera.webp", media: [] };
const jsonResponse = (data: object) => Response.json({ status: "completed", output_text: JSON.stringify(data) });
type RequestBody = { input: Array<{ content: Array<{ type: string; text: string; detail?: string }> }> };
async function image() { return `data:image/png;base64,${(await sharp({ create: { width: 40, height: 30, channels: 3, background: "white" } }).png().toBuffer()).toString("base64")}`; }

test("el código exacto sobrevive a doce candidatos visuales débiles y se reconsulta precio/stock", async () => {
  const requests: RequestBody[] = [];
  const result = await matchSimulatorProductImage(await image(), {
    enabled: true, apiKey: "fake", context: { message: "¿Tiene esta cámara?", recentMessages: [{ role: "user", text: "Busco una cámara para carro" }] },
    findVisualCandidates: async () => Array.from({ length: 12 }, (_, i) => ({ candidate: { ...product, id: `wrong-${i}`, code: `OTHER-${i}` }, distance: 25 + i })),
    findCandidates: async () => [product], readCandidateImage: async () => null,
    refreshCandidate: async () => ({ ...product, unitPrice: 110, stockUnits: 6 }), getCurrencySymbol: async () => "S/",
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body)); requests.push(body);
      return requests.length === 1 ? jsonResponse({ codes: [product.code], searchTerms: ["camara"] }) : jsonResponse({ productId: product.id, confidence: .98, ambiguous: false, evidence: "visible_code" });
    },
  });
  const choices = JSON.parse(requests[1].input[0].content[0].text).candidates;
  assert.equal(choices[0].id, product.id);
  assert.equal(result.status, "matched"); assert.equal(result.product?.code, product.code);
  assert.equal(result.product?.unitPriceValue, 110); assert.equal(result.product?.stockUnits, 6);
  assert.match(result.product?.technicalSpecs ?? "", /1080p/);
  assert.match(JSON.stringify(requests[0].input), /para carro/);
  assert.ok(requests.every(r => r.input[0].content.filter(x => x.type === "input_image").every(x => x.detail === "high")));
});

test("un supuesto acierto visual sin foto de referencia se rechaza", async () => {
  let calls = 0;
  const result = await matchSimulatorProductImage(await image(), { enabled: true, apiKey: "fake", findVisualCandidates: async () => [], findCandidates: async () => [product], readCandidateImage: async () => null,
    fetchImpl: async () => ++calls === 1 ? jsonResponse({ codes: [], searchTerms: ["camara"] }) : jsonResponse({ productId: product.id, confidence: .99, ambiguous: false, evidence: "visual_reference" }),
  });
  assert.equal(result.status, "unmatched"); assert.equal(result.reason, "missing_reference");
});

test("se comparan referencias de candidatos más allá de los primeros cuatro", async () => {
  let calls = 0; const data = await image(); const records = Array.from({ length: 8 }, (_, i) => ({ ...product, id: `p${i}`, code: `N${i}` }));
  const result = await matchSimulatorProductImage(data, { enabled: true, apiKey: "fake", findVisualCandidates: async () => [], findCandidates: async () => records,
    readCandidateImage: async url => url ? data : null, refreshCandidate: async () => records[7], getCurrencySymbol: async () => "S/",
    fetchImpl: async (_url, init) => {
      if (++calls === 1) return jsonResponse({ codes: [], searchTerms: ["camara"] });
      const content = (JSON.parse(String(init?.body)) as RequestBody).input[0].content;
      assert.equal(content.filter(x => x.type === "input_image").length, 9);
      assert.match(JSON.stringify(content), /productId=p7/);
      return jsonResponse({ productId: "p7", confidence: .96, ambiguous: false, evidence: "visual_reference" });
    },
  });
  assert.equal(result.product?.code, "N7");
});

test("un modelo distintivo no desaparece detrás de cientos de coincidencias genéricas", () => {
  const generic = Array.from({ length: 500 }, (_, i) => ({ ...product, id: `generic-${i}`, code: `X${i}`, name: "Audífono blanco con base y pantalla" }));
  const robot = { ...product, id: "eilik", code: "N2448", name: "SQ MINI ROBOT INTELIGENTE Eilik", category: "NOVEDADES" };
  const ranked = rankImageTextCandidates([...generic, robot], ["Eilik", "robot blanco con pantalla y base ovalada"]);
  assert.equal(ranked[0].id, robot.id);
  assert.equal(rankImageTextCandidates([...generic, robot], ["robot móvil con cámara"])[0].id, robot.id);
});

test("las etiquetas revisadas del anuncio recuperan un modelo cuya ficha solo contiene el nombre", () => {
  const camera = { ...product, name: "Cámara frontal doble lente blanca", category: "CAMARAS" };
  const robot = { ...product, id: "ebo", code: "N2449", name: "Mini robot inteligente Ebo Se", recognitionTerms: ["robot cámara mascotas gatos móvil esférico vigilancia"] };
  const ranked = rankImageTextCandidates([camera, robot], ["robot con cámara para mascotas", "robot móvil esférico con lente frontal", "cámara para vigilar gatos"]);
  assert.equal(ranked[0].id, "ebo");
});

test("la ambigüedad entre variantes impide afirmar un producto", async () => {
  let calls = 0;
  const result = await matchSimulatorProductImage(await image(), { enabled: true, apiKey: "fake", findVisualCandidates: async () => [], findCandidates: async () => [product], readCandidateImage: async () => null,
    fetchImpl: async () => ++calls === 1 ? jsonResponse({ codes: [], searchTerms: ["camara"] }) : jsonResponse({ productId: product.id, confidence: .99, ambiguous: true, evidence: "visual_reference" }),
  });
  assert.equal(result.status, "unmatched"); assert.equal(result.reason, "ambiguous");
});

test("la ficha conserva especificaciones estructuradas cuando falta el texto técnico", () => {
  const card = mapAssistantProduct({ ...product, technicalSpecs: null }, "S/");
  assert.match(card.technicalSpecs ?? "", /Resolución: 1080p/); assert.equal(card.boxPriceValue, 750);
});

test("la respuesta de imagen conserva precio, mayorista, caja, stock y ficha técnica sin redactor", async () => {
  const card = mapAssistantProduct(product, "S/"); let passedContext;
  const answer = createSuperBotService({ matchProductImage: async (_image, context) => { passedContext = context; return { status: "matched", product: card, productIsSellable: true, reason: null }; }, composeLiveReply: async () => { throw new Error("No debe recortar la ficha"); } });
  const reply = await answer({ message: "¿Tiene este producto?", imageDataUrl: await image() });
  assert.deepEqual(passedContext, { message: "¿Tiene este producto?", recentMessages: undefined });
  for (const fact of ["N1234", "100.00", "80.00", "3 unidades", "750.00", "8 unidades", "1080p", "USB-C", "/producto/camara-n1234"]) assert.ok(reply.text.includes(fact), fact);
  assert.equal(reply.contextProductCode, product.code);
});

test("producto identificado agotado se distingue de una imagen no reconocida", async () => {
  const answer = createSuperBotService({ matchProductImage: async () => ({ status: "matched", product: mapAssistantProduct({ ...product, stockUnits: 0 }, "S/"), productIsSellable: false, reason: null }) });
  const reply = await answer({ message: "¿Tiene este?", imageDataUrl: await image() });
  assert.match(reply.text, /agotado/); assert.match(reply.text, /N1234/); assert.equal(reply.products, undefined);
});
