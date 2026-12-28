import assert from "node:assert/strict";
import test from "node:test";
import { answerWebAssistant } from "./web-assistant";
import { emptyState, parseReference, rememberReply, restoreConversation, type StoredTurn } from "./web-assistant-context";
import { suggestedSearch, type WebIntent } from "./web-assistant-intent";
import { createShopAssistantService, mapAssistantProduct, type AssistantProductRecord } from "./shop-assistant";
import type { ShopAssistantReply } from "./shop-assistant-types";
import type { SuperBotInput } from "./super-bot";
import { finalizeStoreReply } from "./store-reply-policy";
import { savedWebSession, webChatReadyKey, webSession } from "./web-assistant-session";
import { webPrompts, webFirstName, webWelcome, visibleWebMessages } from "./web-assistant-shortcuts";

function product(n: number): AssistantProductRecord {
  return {
    id: String(n), slug: "p-" + n, code: "P" + n, name: "Parlante para auto " + n,
    category: "Audio", brand: null, description: null, stockUnits: 18,
    unitPrice: n === 2 ? 95 : 70, wholesaleMinQty: 3, wholesalePrice: n === 2 ? 82 : 60,
    boxPrice: null, unitsPerBox: null, isVisible: true,
  };
}

function chat(count = 3) {
  const records = Array.from({ length: count }, (_, i) => product(i + 1));
  const rows: StoredTurn[] = [];
  const calls: SuperBotInput[] = [];
  const stages: boolean[] = [];
  const options = records.map(p => mapAssistantProduct(p, "S/"));
  const intents: Array<WebIntent | null> = [];
  const next: ShopAssistantReply[] = [];
  const send = async (message: string) => {
    const { reply, memory } = await answerWebAssistant({
      message, maxProductCards: 12, recentMessages: [{ role: "user", text: message }],
    }, rows, {
      answer: async input => {
        calls.push(input);
        return next.shift() ?? { text: "Mira las opciones.", products: options };
      },
      products: async codes => ({ records: records.filter(p => codes.includes(p.code)).reverse(), currency: "S/" }),
      infer: async input => { stages.push(input.retry); return intents.shift() ?? null; },
    });
    const final = finalizeStoreReply(reply);
    rows.push({ userMessage: message, finalReply: final.text, replyPayload: { ...final, webState: rememberReply(memory, final) } });
    return final;
  };
  return { send, calls, records, rows, stages, intents, next };
}

test("muestra el carrusel de audífonos sin preguntar por sinónimos, materiales o cancelación de ruido", async () => {
  const models = ["Audífono Bluetooth vincha", "Auricular Bluetooth", "Bluetooth gamer de metal",
    "Bluetooth con cancelación de ruido", "Audífono Bluetooth para chat"].map((name, index) => ({
      ...product(index + 1), name, category: index === 1 ? "Auriculares" : "Audífonos",
    }));
  const answer = createShopAssistantService({
    getBaseData: async () => ({ settings: { businessName: "Super", currencySymbol: "S/", supportHours: "", messengerUrl: "https://m.me/test" }, categories: [] }),
    findProductByCode: async () => null,
    searchVisibleProducts: async () => models,
    getFeaturedProducts: async () => [], getCategoryProducts: async () => [], getRelatedProducts: async () => [],
  });
  const reply = await answer({ message: "Hola, busco audífonos Bluetooth. ¿Qué modelos tienen?", maxProductCards: 12 });
  assert.deepEqual(reply.products?.map(p => p.code), models.map(p => p.code));
});

test("encuentra códigos publicados con colores, espacios o ceros y cotiza la variante exacta", async () => {
  const c = chat(1);
  for (const code of ["O272-AZUL", "04616", "T45-blue", "48/12/20TY99", "RGLO-PAPER", "Kaperh 315", "(A01)", "P957"]) {
    c.records[0].code = code;
    assert.equal((await c.send(code)).contextProductCode, code);
    assert.match((await c.send("¿Y por 3?")).text, /180\.00/);
    const quote = await c.send("Código " + code + " 3 unidades");
    assert.equal(quote.contextProductCode, code);
    assert.match(quote.text, /3 unidades a S\/ 60\.00/);
  }
  assert.equal(c.calls.length, 0);
});

test("cotiza el último modelo sin volver a buscar y respeta el mínimo mayorista vigente", async () => {
  const c = chat(1);
  const speaker = Object.assign(c.records[0], {
    code: "P1014", name: "Parlante para bicicleta 15W", unitPrice: 55, wholesalePrice: 45,
  });
  c.next.push({ text: "Parlante para bicicleta", products: [mapAssistantProduct(speaker, "S/")] });
  await c.send("Busco parlantes para bicicleta");
  for (const message of [
    "¿Cuánto me saldrían 3 unidades?", "cuánto me salen 3 unidades", "¿Cuánto me saldría por tres?",
    "¿Cuánto me salen 3?", "y si llevo tres", "¿cuánto costarían 3 und.?", "3unid", "¿Y 3?",
  ]) {
    const quote = await c.send(message);
    assert.equal(quote.meta?.intent, "web-quote", message);
    assert.equal(quote.contextProductCode, "P1014");
    assert.equal(quote.products?.[0].recommendedQuantity, 3);
    assert.match(quote.text, /3 unidades a S\/ 45\.00 c\/u al por mayor.*S\/ 135\.00/);
  }
  assert.match((await c.send("¿Y si compro 2?")).text, /55\.00.*110\.00.*Desde 3/);
  speaker.wholesaleMinQty = 4;
  speaker.wholesalePrice = 42.50;
  assert.match((await c.send("¿Cuánto me saldrían 3 unidades?")).text, /55\.00.*165\.00.*Desde 4/);
  assert.match((await c.send("¿Y cuatro unidades?")).text, /42\.50.*170\.00/);
  assert.equal(c.calls.length, 1);
});

test("una cotización que antes se interpretó como búsqueda no borra la última selección", async () => {
  const c = chat(1);
  await c.send("parlante para auto");
  const failed = { meta: { intent: "web-search-clarification" }, webState: emptyState() };
  c.rows.push({ userMessage: "¿Cuánto me saldrían 3 unidades?", finalReply: "¿Qué producto?", replyPayload: failed });
  assert.equal((await c.send("3 unidades")).contextProductCode, "P1");
  c.rows.push({ userMessage: "Necesito una licuadora", finalReply: "¿Qué producto?", replyPayload: failed });
  assert.equal((await c.send("3 unidades")).products, undefined);
});

test("una cantidad no elige el tercer modelo ni se confunde con códigos o medidas", async () => {
  const c = chat();
  await c.send("parlantes");
  const question = await c.send("¿Cuánto me saldrían 3 unidades?");
  assert.equal(question.meta?.intent, "web-reference-clarification");
  const quote = await c.send("el segundo");
  assert.equal(quote.contextProductCode, "P2");
  assert.match(quote.text, /82\.00.*246\.00/);
  assert.equal((await c.send("¿Y el primero?")).products?.[0].recommendedQuantity, undefined);
  for (const message of ["Parlante de 3 W", "Dame el P1014", "3 unidades de audífonos", "3.5 unidades"]) {
    assert.equal(parseReference(message, emptyState()), null);
  }
});

test("el menú entrega enlaces reales y no cambia la selección del cliente", async () => {
  const c = chat();
  await c.send("parlantes");
  await c.send("el segundo");
  const catalog = await c.send(webPrompts[0]);
  assert.equal(catalog.quickActions?.[0].href, "https://tiendavirtualsuper.com/catalogo");
  assert.match(catalog.text, /Generar mi pedido.*Enviar pedido/);
  const shipping = await c.send(webPrompts[1]);
  assert.match(shipping.text, /delivery en Lima y envíos a todo el Perú/);
  assert.match(shipping.quickActions?.[0].href ?? "", /^https:\/\/m\.me\//);
  const advisor = await c.send(webPrompts[2]);
  assert.match(advisor.text, /Messenger/);
  assert.equal(advisor.quickActions?.[0].href, shipping.quickActions?.[0].href);
  assert.equal((await c.send("método de envío")).meta?.intent, "web-shipping");
  assert.equal((await c.send("hablar con una asesora")).meta?.intent, "web-advisor");
  const quote = await c.send("¿cuánto me saldrían tres unidades?");
  assert.equal(quote.contextProductCode, "P2");
  assert.match(quote.text, /82\.00.*246\.00/);
  assert.equal(c.calls.length, 1);
  await c.send("ver catálogo de cámaras");
  assert.equal(c.calls.length, 2);
});

test("el segundo, mayorista y alternativa mantienen selección, cantidad y uso", async () => {
  const c = chat();
  await c.send("Busco parlantes");
  assert.equal((await c.send("¿cuánto cuesta el segundo?")).contextProductCode, "P2");
  assert.match((await c.send("¿Y por 6?")).text, /82\.00.*492\.00/);
  c.records[2].name = "Parlante diseño carro";
  c.records[0].name = "Parlante de auto";
  c.records[2].wholesalePrice = 1;
  const other = await c.send("¿Tienes uno más económico?");
  assert.equal(other.contextProductCode, "P1");
  assert.match(other.text, /360\.00/);
  assert.equal(c.calls.length, 1);
  assert.deepEqual(c.stages, [false]);
});

test("las doce posiciones originales sobreviven a mensajes intermedios y a la recarga", async () => {
  const c = chat(12);
  await c.send("parlantes");
  for (let i = 1; i <= 12; i++) {
    assert.equal((await c.send("la opción " + i)).contextProductCode, "P" + i);
  }
  c.rows.splice(0, 12);
  assert.equal((await c.send("el primero")).contextProductCode, "P1");
  assert.equal((await c.send("la última")).contextProductCode, "P12");
  assert.equal((await c.send("la décima")).contextProductCode, "P10");
  assert.equal((await c.send("kuanto el segndo")).contextProductCode, "P2");
  assert.match((await c.send("x6")).text, /492\.00/);
});

test("un diseño decorativo no indica compatibilidad, aunque coincida con el uso pedido", async () => {
  const c = chat();
  c.records[0].name = "Parlante de auto";
  c.records[2].name = "Parlante diseño carro";
  c.next.push({ text: "Opciones", products: c.records.map(p => mapAssistantProduct(p, "S/")) });
  const choices = await c.send("parlantes para auto");
  assert.deepEqual(choices.products?.map(p => p.code), ["P1", "P2"]);
  await c.send("el primero");
  assert.equal((await c.send("otro más barato")).products, undefined);
});

test("una referencia ambigua, inexistente o sin historial nunca inventa un artículo", async () => {
  const c = chat();
  assert.equal((await c.send("el segundo")).products, undefined);
  await c.send("parlantes");
  for (const text of ["ese", "¿precio?", "por seis", "el cuarto", "el primero y el segundo"]) {
    assert.equal((await c.send(text)).meta?.intent, "web-reference-clarification");
  }
  assert.equal((await c.send("el primero")).contextProductCode, "P1");
  assert.equal((await chat().send("el primero")).products, undefined);
});

test("vuelve a leer precio, stock y visibilidad y no sustituye una posición agotada", async () => {
  const c = chat();
  await c.send("parlantes");
  c.records[1].unitPrice = 101;
  assert.match((await c.send("el segundo")).text, /101\.00/);
  c.records[1].stockUnits = 2;
  assert.doesNotMatch((await c.send("por seis")).text, /total|492/i);
  assert.equal((await c.send("2")).contextProductCode, "P2");
  for (const change of [{ stockUnits: 0 }, { stockUnits: 5, isVisible: false }, { isVisible: true, unitPrice: 0 }]) {
    Object.assign(c.records[1], change);
    const result = await c.send("el segundo");
    assert.equal(result.products, undefined);
    assert.equal(result.meta?.intent, "web-out-of-stock");
  }
});

test("prioriza el historial del servidor y elimina la pregunta repetida de clientes anteriores", () => {
  const fallback = [{ role: "assistant" as const, text: "¿Qué tipo?" }, { role: "user" as const, text: "de mesa" }];
  assert.deepEqual(restoreConversation([], fallback, "de mesa").history, fallback.slice(0, 1));
  const rows = [{ userMessage: "hola", finalReply: "hola", replyPayload: { products: [{ name: "a", code: "A" }] } }];
  const restored = restoreConversation(rows, fallback, "de mesa");
  assert.equal(restored.memory.selected, "A");
  assert.equal(restored.history.at(-1)?.text, "hola");
  assert.deepEqual(restoreConversation([], fallback, "de mesa").memory, emptyState());
});

test("respeta cambios de tema, garantías y preguntas de aclaración", async () => {
  const c = chat();
  await c.send("parlantes");
  await c.send("el primero");
  c.next.push({ text: "Garantía de fábrica", meta: { intent: "warranty" } });
  await c.send("¿Qué garantía tiene?");
  c.next.push({ text: "¿Qué tipo de ventilador buscas: de mesa o de techo?", meta: { intent: "product_type_clarification" } });
  await c.send("ahora quiero un ventilador");
  await c.send("de mesa");
  assert.match(c.calls.at(-1)?.recentMessages?.at(-1)?.text ?? "", /Qué tipo/);
  assert.equal(c.calls.at(-1)?.productContextCode, undefined);
  assert.equal(c.calls.at(-1)?.recentMessages?.length, 8);
});

test("la IA puede elegir una posición válida, pero no un código inventado ni una cantidad", async () => {
  const c = chat();
  await c.send("parlantes");
  c.intents.push({ kind: "reference", confidence: 0.97, position: 2, query: null });
  assert.equal((await c.send("el que tiene bluetooth")).contextProductCode, "P2");
  c.intents.push({ kind: "reference", confidence: 0.97, position: 9, query: null });
  assert.equal((await c.send("el de atrás")).contextProductCode, undefined);
  assert.equal(c.calls.length, 2);
});

test("reintenta una búsqueda fallida y exige confirmación para un sinónimo no literal", async () => {
  const c = chat(1);
  c.next.push({ text: "No pude identificar el producto", meta: { intent: "product_clarification" } });
  c.intents.push(null, { kind: "search", confidence: 0.95, position: null, query: "parlante" });
  const result = await c.send("bocina para escuchar música");
  assert.deepEqual(c.stages, [false, true]);
  assert.equal(result.products, undefined);
  assert.equal(result.meta?.intent, "web-suggestion");
  assert.equal((await c.send("sí")).contextProductCode, "P1");
});

test("rechaza cambios de modelo y de medidas propuestos por IA", () => {
  const suggestion = (query: string): WebIntent => ({ kind: "search", confidence: 1, position: null, query });
  assert.equal(suggestedSearch("tablet de 32 pulgadas", suggestion("tablet 32 GB")), null);
  assert.equal(suggestedSearch("iphone 15", suggestion("iphone 16")), null);
  assert.equal(suggestedSearch("parlanets", suggestion("parlantes"))?.close, true);
});

test("reanuda la sesión local tras cerrar la pestaña, aísla enlaces privados y permite empezar de cero", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => { data.delete(k); },
    clear: () => data.clear(), length: 0, key: () => null,
  };
  const tab = { localStorage: storage, sessionStorage: { ...storage, getItem: () => null, setItem: () => {} } };
  const create = () => crypto.randomUUID();
  const id = webSession(create, null, false, tab);
  const link = create();
  assert.equal(webSession(create, link, false, tab), link);
  assert.equal(webSession(create, null, false, tab), id);
  const next = webSession(create, null, true, tab);
  assert.notEqual(next, id);
  assert.equal(webSession(create, null, false, tab), next);
  for (const k of data.keys()) data.set(k, JSON.stringify({ id: next, expires: 0 }));
  assert.notEqual(webSession(create, null, false, tab), next);
});

test("renueva el chat después de 24 horas y una pestaña antigua no revierte la nueva consulta", t => {
  const day = 86_400_000;
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  function storage(): Storage {
    const data = new Map<string, string>();
    return {
      getItem: key => data.get(key) ?? null,
      setItem: (key, value) => { data.set(key, value); },
      removeItem: key => { data.delete(key); },
      clear: () => data.clear(), length: 0, key: () => null,
    };
  }
  const localStorage = storage();
  const openTab = () => ({ sessionStorage: storage(), localStorage });
  const create = () => crypto.randomUUID();
  const original = openTab();
  const id = webSession(create, null, false, original);
  now += 30 * day;
  assert.equal(webSession(create, null, false, openTab()), id);
  now += 350 * day;
  assert.equal(webSession(create, null, false, openTab()), id);
  const next = webSession(create, null, true, openTab());
  assert.notEqual(next, id);
  const announced = localStorage.getItem(webChatReadyKey);
  assert.ok(announced && !announced.includes(next));
  for (let i = 0; i < 20; i++) {
    now += 100;
    const tab = openTab();
    assert.equal(savedWebSession(tab), next);
    assert.equal(webSession(create, null, false, tab), next);
    assert.equal(localStorage.getItem(webChatReadyKey), announced);
  }
  assert.equal(webSession(create, null, false, original), next);
  assert.notEqual(webSession(create, null, false, { ...openTab(), localStorage: storage() }), next);
  now += 366 * day;
  assert.notEqual(webSession(create, null, false, original), next);
});

test("conserva el chat de la pestaña cuando el navegador bloquea el almacenamiento persistente", () => {
  let value: string | null = null;
  const tab = {
    get localStorage(): Storage { throw new Error("blocked"); },
    sessionStorage: {
      getItem: () => value, setItem: (_: string, id: string) => { value = id; },
      removeItem: () => {}, clear: () => {}, length: 0, key: () => null,
    },
  };
  const create = () => crypto.randomUUID();
  const id = webSession(create, null, false, tab);
  assert.equal(webSession(create, "invalid", false, tab), id);
});

test("el saludo usa solo el nombre de esta conversación y nunca el código de la tienda", () => {
  assert.equal(webWelcome(webFirstName("  MARK Pérez  ")), "¡Hola, Mark! ¡Bienvenido a Importaciones Super 🦁! ¿Qué producto estás buscando?");
  assert.equal(webFirstName("maría López · WEB-123456789A", "WEB-123456789A"), "María");
  assert.equal(webFirstName("Mark · WEB-123456789A", "WEB-987654321B"), "");
  assert.equal(webFirstName("Visitante WEB-123456789A", "WEB-123456789A"), "");
  assert.equal(webFirstName("987654321"), "");
  assert.equal(webWelcome(""), "¡Hola! ¡Bienvenido a Importaciones Super 🦁! ¿Qué producto estás buscando?");
});

test("los avisos de contacto quedan internos incluso al actualizar datos, sin ocultar textos reales ni menús", () => {
  const event = { text: "Compartí mis datos de contacto.", meta: {intent: "web-contact"} };
  const menu = { text: "Opciones", quickActions: [{label:"Abrir",href:"https://example.com"}] };
  const typed = { text: event.text };
  const history = [event, menu, typed, event];
  assert.deepEqual(visibleWebMessages(history), [menu, typed]);
  assert.equal(history.length, 4);
});
