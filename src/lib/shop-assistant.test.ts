import assert from "node:assert/strict";
import test from "node:test";
import type {
  AssistantCategoryRecord,
  AssistantProductRecord,
  AssistantSettingsRecord,
  ShopAssistantRepository,
} from "@/lib/shop-assistant";
import { createShopAssistantService, matchesAllRequiredSearchTerms } from "@/lib/shop-assistant";
import { buildGiftReply, detectGiftIntent, getGiftKeywords } from "@/lib/shop-gift-intent";
import { answerSuperBot, createSuperBotService, isCatalogLinkRequest } from "@/lib/super-bot";
import {
  deriveConversationProductState,
  reconcileConversationProductSelections,
} from "@/lib/conversation-product-state";

const settings: AssistantSettingsRecord = {
  businessName: "Importaciones Super",
  currencySymbol: "S/",
  supportHours: "Lun a sáb 8:00 am - 7:00 pm",
  messengerUrl: "https://m.me/importacionessuperoficial",
};

const categories: AssistantCategoryRecord[] = [
  { id: "cat-bebidas", name: "Bebidas", slug: "bebidas" },
  { id: "cat-limpieza", name: "Limpieza", slug: "limpieza" },
  { id: "cat-audio", name: "Auriculares", slug: "auriculares" },
  { id: "cat-perifericos", name: "Periféricos", slug: "perifericos" },
];

const products: AssistantProductRecord[] = [
  {
    id: "p1",
    slug: "agua-de-mesa-625ml-aga-100",
    code: "AGA-100",
    name: "Agua de Mesa 625ml",
    description: "Caja ideal para reposición rápida.",
    brand: "Aqua Fresh",
    category: "Bebidas",
    categoryId: "cat-bebidas",
    unitPrice: 1.4,
    wholesalePrice: 1.25,
    wholesaleMinQty: 12,
    boxPrice: 30,
    unitsPerBox: 24,
    stockUnits: 48,
  },
  {
    id: "p2",
    slug: "gaseosa-naranja-500ml-gas-200",
    code: "GAS-200",
    name: "Gaseosa Naranja 500ml",
    description: "Bebida de impulso para mostrador.",
    brand: "Fizz Pop",
    category: "Bebidas",
    categoryId: "cat-bebidas",
    unitPrice: 2.4,
    wholesalePrice: 2.1,
    wholesaleMinQty: 6,
    boxPrice: 54,
    unitsPerBox: 24,
    stockUnits: 60,
  },
  {
    id: "p3",
    slug: "lejia-multiusos-1l-lim-310",
    code: "LIM-310",
    name: "Lejía Multiusos 1L",
    description: "Limpieza de hogar y negocio.",
    brand: "Clean House",
    category: "Limpieza",
    categoryId: "cat-limpieza",
    unitPrice: 4.5,
    wholesalePrice: null,
    wholesaleMinQty: 3,
    boxPrice: null,
    unitsPerBox: null,
    stockUnits: 8,
  },
  {
    id: "p4",
    slug: "audifono-bluetooth-basico-aud-025",
    code: "AUD-025",
    name: "Audifono Bluetooth Basico",
    description: "Audio compacto para uso diario.",
    brand: "Sound Max",
    category: "Auriculares",
    categoryId: "cat-audio",
    unitPrice: 24.9,
    wholesalePrice: 22,
    wholesaleMinQty: 6,
    boxPrice: null,
    unitsPerBox: null,
    stockUnits: 20,
  },
  {
    id: "p5",
    slug: "auricular-bluetooth-pro-aud-040",
    code: "AUD-040",
    name: "Auricular Bluetooth Pro",
    description: "Audio inalambrico con estuche.",
    brand: "Sound Max",
    category: "Auriculares",
    categoryId: "cat-audio",
    unitPrice: 39.9,
    wholesalePrice: 35,
    wholesaleMinQty: 6,
    boxPrice: null,
    unitsPerBox: null,
    stockUnits: 15,
  },
  {
    id: "p6",
    slug: "teclado-bluetooth-compacto-tec-111",
    code: "TEC-111",
    name: "Teclado Bluetooth Compacto",
    description: "Teclado portátil para trabajo diario.",
    brand: "Key Pro",
    category: "Periféricos",
    categoryId: "cat-perifericos",
    unitPrice: 58.9,
    wholesalePrice: 52.5,
    wholesaleMinQty: 6,
    boxPrice: null,
    unitsPerBox: null,
    stockUnits: 28,
  },
  {
    id: "p7",
    slug: "repetidor-wifi-300mbps-net-300",
    code: "NET-300",
    name: "Repetidor WiFi 300 Mbps",
    description: "Extensor de señal inalámbrica para ampliar la cobertura de internet.",
    brand: "Net Pro",
    category: "Redes",
    categoryId: null,
    unitPrice: 49.9,
    wholesalePrice: null,
    wholesaleMinQty: 1,
    boxPrice: null,
    unitsPerBox: null,
    stockUnits: 18,
  },
];

function containsNormalized(haystack: string, needle: string) {
  return haystack.toLowerCase().includes(needle.toLowerCase());
}

function createMockRepository(
  overrides: Partial<ShopAssistantRepository> = {},
): ShopAssistantRepository {
  return {
    async getBaseData() {
      return { settings, categories };
    },
    async findProductByCode(code) {
      return products.find((product) => product.code.toLowerCase() === code.toLowerCase()) ?? null;
    },
    async searchVisibleProducts(query) {
      return products.filter(product => matchesAllRequiredSearchTerms(product, query));
    },
    async getFeaturedProducts() {
      return [products[0], products[1]];
    },
    async getCategoryProducts(categoryId) {
      return products.filter((product) => product.categoryId === categoryId);
    },
    async getRelatedProducts(product) {
      return products.filter(
        (candidate) => candidate.id !== product.id && candidate.categoryId === product.categoryId,
      );
    },
    ...overrides,
  };
}

const answerShopAssistant = createShopAssistantService(createMockRepository());

test("no confunde una máquina de hielo con una cortadora de cabello", () => {
  const hairClipper: AssistantProductRecord = {
    ...products[0],
    id: "clipper",
    code: "CLIP-1",
    name: "Máquina cortadora de cabello",
    description: "Cortadora eléctrica para barbería.",
    category: "Cuidado personal",
  };
  const iceMachine: AssistantProductRecord = {
    ...products[0],
    id: "ice-machine",
    code: "ICE-1",
    name: "Máquina de hielo",
    description: "Produce cubos de hielo.",
    category: "Electrodomésticos",
  };

  assert.equal(matchesAllRequiredSearchTerms(hairClipper, "maquinade hielo"), false);
  assert.equal(matchesAllRequiredSearchTerms(iceMachine, "maquinade hielo"), true);
});

test("trata los sinónimos de extensor como alternativas y conserva pantalla como requisito", () => {
  const screenExtender: AssistantProductRecord = {
    ...products[0],
    id: "screen-extender",
    code: "PC401",
    name: "Extensor de pantalla para laptop",
    description: "Pantalla adicional de 14 pulgadas.",
    category: "Laptop",
  };

  assert.equal(matchesAllRequiredSearchTerms(screenExtender, "extensor extensores repetidor repetidores range extender pantalla"), true);
});

test("ignora una consulta de ofertas sin producto concreto", async () => {
  const reply = await answerShopAssistant({ message: "muéstrame ofertas" });

  assert.equal(reply.text, "");
  assert.equal(reply.products, undefined);
});

test("envía el enlace de la tienda ante solicitudes de catálogo y sus variantes", async () => {
  const catalogRequests = [
    "catálogo",
    "Quiero el catálogo completo",
    "¿Me pasas el catalog?",
    "catalogos actualizados",
    "cata",
    "catalgo virtual",
    "cataglafo de productos",
    "cataloguito",
  ];

  for (const message of catalogRequests) {
    assert.equal(isCatalogLinkRequest(message), true, message);

    const reply = await answerSuperBot({ message });
    assert.match(reply.text, /https:\/\/catalogos\.tiendasuperperu\.com\//);
    assert.equal(reply.quickActions?.[0]?.href, "https://catalogos.tiendasuperperu.com/");
    assert.equal(reply.meta?.intent, "catalog-link");
  }
});

test("recomienda un regalo con presupuesto y contexto de ocasión", async () => {
  const reply = await answerShopAssistant({
    message: "recomiendame algo para regalar por cumpleaños con presupuesto 25 soles",
  });

  assert.equal(reply.products?.[0].code, "AUD-025");
  assert.ok(containsNormalized(reply.text, "cumpleaños"));
  assert.ok(containsNormalized(reply.text, "25"));
});

test("ignora ofertas aunque no existan productos destacados", async () => {
  const fallbackAssistant = createShopAssistantService(
    createMockRepository({
      async getFeaturedProducts() {
        return [];
      },
    }),
  );

  const reply = await fallbackAssistant({ message: "muéstrame ofertas" });

  assert.equal(reply.text, "");
  assert.equal(reply.products, undefined);
});

test("resuelve categorías activas", async () => {
  const reply = await answerShopAssistant({ message: "qué categorías tienes" });

  assert.ok(containsNormalized(reply.text, "bebidas"));
  assert.ok(containsNormalized(reply.text, "limpieza"));
  assert.ok(reply.quickActions?.some((action) => action.href === "/?category=bebidas"));
});

test("resuelve precio por código aunque el código venga con espacios", async () => {
  const reply = await answerShopAssistant({ message: "precio del codigo aga 100" });

  assert.equal(reply.contextProductCode, "AGA-100");
  assert.ok(containsNormalized(reply.text, "precio unitario"));
  assert.ok(containsNormalized(reply.text, "mayorista desde 12"));
  assert.ok(reply.products?.[0].code === "AGA-100");
});

test("emite una derivada propia de Telegram solo para una foto local verificada", async () => {
  const o864: AssistantProductRecord = {
    ...products[0],
    id: "o864-telegram-image",
    slug: "o864-power-bank",
    code: "O864",
    name: "Power bank 20 W",
    localImageUrl: "/uploads/products/erp-o864-a9bcf84ff152.webp",
    sourceImageUrl: "https://original.negocioserp.com/storage/uploads/items/o864.jpg",
  };
  const assistant = createShopAssistantService(createMockRepository({
    async findProductByCode(code) {
      return code.toUpperCase() === "O864" ? o864 : null;
    },
  }));

  const reply = await assistant({ message: "precio del codigo o864" });

  assert.equal(reply.products?.[0]?.telegramImageUrl, "/api/telegram/product-image/O864");
  assert.equal(reply.products?.[0]?.imageUrl, o864.localImageUrl);
});

test("usa el contexto para responder seguimiento de precio sin mostrar cajón", async () => {
  const reply = await answerShopAssistant({
    message: "y por mayor cuanto cuesta",
    productContextCode: "AGA-100",
  });

  assert.equal(reply.contextProductCode, "AGA-100");
  assert.ok(containsNormalized(reply.text, "precio unitario"));
  assert.ok(containsNormalized(reply.text, "mayorista desde 12"));
  assert.ok(!containsNormalized(reply.text, "cajón"));
});

test("limita el contexto de producto a seguimientos reales y no repite la tarjeta en delivery", async () => {
  const shipping = await answerShopAssistant({
    message: "¿Hacen envío?",
    productContextCode: "AGA-100",
  });

  assert.match(shipping.text, /delivery en Lima/i);
  assert.match(shipping.text, /distrito o ciudad/i);
  assert.equal(shipping.products, undefined);

  const lima = await answerShopAssistant({
    message: "Soy de Lima",
    productContextCode: "AGA-100",
    recentMessages: [{ role: "assistant", text: shipping.text }],
  });

  assert.match(lima.text, /distrito de Lima/i);
  assert.equal(lima.products, undefined);

  const district = await answerShopAssistant({
    message: "Comas",
    productContextCode: "AGA-100",
    recentMessages: [{ role: "assistant", text: lima.text }],
  });

  assert.match(district.text, /cobertura y el costo/i);
  assert.equal(district.products, undefined);
});

test("una búsqueda nueva descarta el producto de contexto", async () => {
  const reply = await answerShopAssistant({
    message: "busco audífonos",
    productContextCode: "AGA-100",
  });

  assert.ok(reply.products?.every((product) => product.category === "Auriculares"));
  assert.ok(!reply.products?.some((product) => product.code === "AGA-100"));
});

test("resume varias líneas seleccionadas antes de cotizar el pedido", async () => {
  const first = await answerShopAssistant({ message: "quiero 2 AGA-100" });
  const second = await answerShopAssistant({
    message: "también 3 AUD-025",
    recentMessages: [
      { role: "user", text: "quiero 2 AGA-100" },
      { role: "assistant", text: first.text },
    ],
  });
  const reply = await answerShopAssistant({
    message: "quiero hacer el pedido",
    recentMessages: [
      { role: "user", text: "quiero 2 AGA-100" },
      { role: "assistant", text: first.text },
      { role: "user", text: "también 3 AUD-025" },
      { role: "assistant", text: second.text },
    ],
  });

  assert.equal(reply.meta?.intent, "multi-product-quote");
  assert.match(reply.text, /AGA-100/);
  assert.match(reply.text, /AUD-025/);
  assert.match(reply.text, /Total estimado/);
  assert.equal(reply.products, undefined);
});

test("avisa cuando un producto oculto o agotado coincide con la consulta", async () => {
  const unavailable: AssistantProductRecord = {
    ...products[0],
    id: "agotado-1",
    code: "AGOT-1",
    name: "Producto agotado",
    stockUnits: 0,
    isVisible: false,
  };
  const assistant = createShopAssistantService(createMockRepository({
    async findProductByCode(code) {
      return code === "AGOT-1" ? unavailable : null;
    },
    async searchVisibleProducts() {
      return [];
    },
    async searchUnavailableProducts() {
      return [unavailable];
    },
  }));

  const byCode = await assistant({ message: "precio AGOT-1" });
  const byName = await assistant({ message: "producto agotado" });

  for (const reply of [byCode, byName]) {
    assert.equal(reply.meta?.intent, "product-unavailable");
    assert.match(reply.text, /se acaba de agotar|no está disponible/i);
    assert.match(reply.text, /grupo de WhatsApp/i);
    assert.equal(reply.products, undefined);
  }
});

test("devuelve productos similares cuando el usuario lo pide", async () => {
  const reply = await answerShopAssistant({
    message: "tienes algo parecido",
    productContextCode: "AGA-100",
  });

  assert.ok(containsNormalized(reply.text, "mejor alternativa"));
  assert.equal(reply.products?.[0].code, "GAS-200");
});

test("continúa una búsqueda de JBL con nuevas tarjetas y no mezcla captions anteriores", async () => {
  const speakers = ["JBL-1", "JBL-2", "JBL-3", "JBL-4", "JBL-5"].map((code, index) => ({
    ...products[0],
    id: `speaker-${index + 1}`,
    slug: `parlante-jbl-${index + 1}`,
    code,
    name: `Parlante JBL modelo ${index + 1}`,
    brand: "JBL",
    category: "Parlantes",
    categoryId: null,
    unitPrice: 100 + index,
  }));
  const queries: string[] = [];
  const assistant = createShopAssistantService(createMockRepository({
    async getBaseData() {
      return {
        settings,
        categories: [...categories, { id: "cat-speakers", name: "Parlantes", slug: "parlantes" }],
      };
    },
    async searchVisibleProducts(query) {
      queries.push(query);
      return speakers.filter((product) => matchesAllRequiredSearchTerms(product, query));
    },
  }));

  const reply = await assistant({
    message: "Tiene otras opciones?",
    recentMessages: [
      { role: "user", text: "Hola, tienes parlantes JBL?" },
      { role: "assistant", text: "(JBL-1) Parlante JBL modelo 1 · JBL-1" },
      { role: "assistant", text: "(JBL-2) Parlante JBL modelo 2 · JBL-2" },
      { role: "assistant", text: "(JBL-3) Parlante JBL modelo 3 · JBL-3" },
      { role: "assistant", text: "Sí, tenemos Grip, Clip y Party Box. ¿Cuál te interesa?" },
    ],
    shownProductCodes: ["JBL-1", "JBL-2", "JBL-3"],
  });

  assert.deepEqual(queries, ["parlantes jbl"]);
  assert.deepEqual(reply.products?.map((product) => product.code), ["JBL-4", "JBL-5"]);
  assert.ok(reply.text.trim());
});

test("envía tres recomendaciones verificadas y acciones para continuar o pedir el catálogo", async () => {
  const speakers = Array.from({ length: 7 }, (_, index) => ({
    ...products[0],
    id: `recommendation-speaker-${index + 1}`,
    slug: `parlante-jbl-recomendacion-${index + 1}`,
    code: `JBL-R${index + 1}`,
    name: `Parlante JBL recomendado ${index + 1}`,
    brand: "JBL",
    category: "Parlantes",
    categoryId: null,
    unitPrice: 90 + index,
  }));
  const assistant = createShopAssistantService(createMockRepository({
    async searchVisibleProducts(query) {
      return speakers.filter((product) => matchesAllRequiredSearchTerms(product, query));
    },
  }));

  const reply = await assistant({ message: "Busco parlantes JBL" });

  assert.equal(reply.products?.length, 3);
  assert.deepEqual(reply.products?.map((product) => product.code), ["JBL-R1", "JBL-R2", "JBL-R3"]);
  assert.equal(reply.text, "Tenemos 7 productos JBL en stock. Te comparto 3 opciones referenciales. ¿Deseas ver el catálogo completo?");
  assert.deepEqual(reply.channelActions, [
    { kind: "show-more", label: "Ver más opciones", message: "Muéstrame más opciones" },
    { kind: "request-catalog", label: "Solicitar catálogo", message: "Quiero catálogo de parlantes jbl" },
  ]);
});

test("mantiene la intersección de categoría y marca sin contaminar audífonos JBL", async () => {
  const matching = Array.from({ length: 6 }, (_, index) => ({
    ...products[0], id: `jbl-speaker-${index}`, code: `JBL-S${index}`, name: `Parlante JBL ${index}`,
    brand: "JBL", category: "Parlantes", categoryId: null,
  }));
  const headphones = { ...products[0], id: "jbl-headphones", code: "JBL-AUD", name: "Audífonos JBL", brand: "JBL", category: "Audio", categoryId: null };
  const assistant = createShopAssistantService(createMockRepository({
    async searchVisibleProducts(query) {
      return [...matching, headphones].filter((product) => matchesAllRequiredSearchTerms(product, query));
    },
  }));

  const reply = await assistant({ message: "Hola, ¿tienen parlantes JBL?" });
  assert.equal(reply.products?.length, 3);
  assert.ok(reply.products?.every((product) => /parlante/i.test(product.name)));
  assert.equal(reply.text, "Tenemos 6 productos JBL en stock. Te comparto 3 opciones referenciales. ¿Deseas ver el catálogo completo?");
});

test("mantiene líneas de compra independientes tras un PDF y abre una nueva búsqueda con también", async () => {
  const speakers = Array.from({ length: 6 }, (_, index) => ({
    ...products[0], id: `state-speaker-${index}`, code: `JBL-${index + 1}`,
    name: index === 0 ? "Parlante JBL Clip 5" : `Parlante JBL modelo ${index + 1}`,
    brand: "JBL", category: "Parlantes", categoryId: null,
  }));
  const fans = Array.from({ length: 6 }, (_, index) => ({
    ...products[0], id: `state-fan-${index}`, code: index === 0 ? "N368" : `FAN-${index + 1}`,
    name: index === 0 ? "VENTILADOR DESKTOP FAN AIR FAN" : `VENTILADOR DE MESA ${index + 1}`,
    brand: null, category: "Ventiladores", categoryId: null,
  }));
  const catalog = [...speakers, ...fans];
  const assistant = createShopAssistantService(createMockRepository({
    async searchVisibleProducts(query) {
      return catalog.filter((product) => matchesAllRequiredSearchTerms(product, query));
    },
  }));
  const afterPdf = [
    { role: "user" as const, text: "Busco parlantes JBL" },
    { role: "assistant" as const, text: "Tenemos 6 productos JBL en stock. ¿Quieres ver el catálogo completo?" },
    { role: "user" as const, text: "sí" },
    { role: "assistant" as const, text: "Aquí está el catálogo completo." },
  ];

  const fanReply = await assistant({ message: "busco también ventiladores", recentMessages: afterPdf });
  assert.equal(fanReply.meta?.intent, "product_type_clarification");
  assert.match(fanReply.text, /ventiladores/i);
  assert.deepEqual(fanReply.searchClarification?.map(option => option.code).sort(), ["FAN-2", "N368"]);
  assert.equal(fanReply.products, undefined);

  const rawState = deriveConversationProductState(
    [...afterPdf, { role: "user", text: "busco también ventiladores" }, { role: "assistant", text: fanReply.text }],
    "quiero tres Clip 5 y también un ventilador N368",
  );
  const state = reconcileConversationProductSelections(rawState, [
    { lineId: "line-3", code: "JBL-1", name: "Parlante JBL Clip 5", brand: "JBL", category: "Parlantes" },
    { lineId: "line-4", code: "N368", name: "VENTILADOR DESKTOP FAN AIR FAN", category: "Ventiladores" },
  ]);
  assert.deepEqual(state.lines.map((line) => ({ query: line.query, quantity: line.quantity, code: line.selectedProductCode })), [
    { query: "parlantes jbl", quantity: 3, code: "JBL-1" },
    { query: "ventiladores", quantity: 1, code: "N368" },
  ]);
});

test("recupera masajeadores por plural y por frase natural sin resultados no sustentados", async () => {
  const massageProducts = Array.from({ length: 6 }, (_, index) => ({
    ...products[0], id: `massage-${index}`, code: `MAS-${index + 1}`,
    name: index === 0 ? "DISPOSITIVO DE CUIDADO" : `MASAJEADOR RECARGABLE ${index + 1}`,
    description: "Equipo para masaje corporal y cuidado personal.",
    technicalSpecs: "Tipo de producto: Masajeador",
    category: "Cuidado personal", categoryId: null,
  }));
  const assistant = createShopAssistantService(createMockRepository({
    async searchVisibleProducts(query) {
      return massageProducts.filter((product) => matchesAllRequiredSearchTerms(product, query));
    },
  }));

  for (const message of ["¿tiene masajeadores?", "¿tiene máquinas para hacer masajes?"]) {
    const reply = await assistant({ message });
    assert.equal(reply.products?.length, 3, message);
    assert.ok(reply.products?.every((product) => /masaje|cuidado/i.test(`${product.name} ${product.description}`)), message);
  }
});

test("respeta la configuración que limita las tarjetas y oculta acciones opcionales", async () => {
  const speakers = Array.from({ length: 4 }, (_, index) => ({
    ...products[0], id: `limited-speaker-${index + 1}`, code: `JBL-L${index + 1}`,
    name: `Parlante JBL limitado ${index + 1}`, brand: "JBL", category: "Parlantes", categoryId: null,
  }));
  const assistant = createShopAssistantService(createMockRepository({
    async getBaseData() {
      return { settings: { ...settings, botProductCardLimit: 2, botMoreOptionsEnabled: false, botCatalogActionEnabled: false }, categories };
    },
    async searchVisibleProducts(query) {
      return speakers.filter((product) => matchesAllRequiredSearchTerms(product, query));
    },
  }));

  const reply = await assistant({ message: "Busco parlantes JBL" });
  assert.equal(reply.products?.length, 2);
  assert.equal(reply.channelActions, undefined);
});

test("usa los captions anteriores como respaldo mientras el bridge migra a shownProductCodes", async () => {
  const speakers = ["JBL-1", "JBL-2", "JBL-3", "JBL-4"].map((code, index) => ({
    ...products[0],
    id: `caption-speaker-${index + 1}`,
    slug: `caption-parlante-jbl-${index + 1}`,
    code,
    name: `Parlante JBL modelo ${index + 1}`,
    brand: "JBL",
    category: "Parlantes",
    categoryId: null,
    unitPrice: 100 + index,
  }));
  const assistant = createShopAssistantService(createMockRepository({
    async searchVisibleProducts(query) {
      return speakers.filter((product) => matchesAllRequiredSearchTerms(product, query));
    },
  }));

  const reply = await assistant({
    message: "muéstrame más",
    recentMessages: [
      { role: "user", text: "Busco parlantes JBL" },
      { role: "assistant", text: "(JBL-1) Parlante JBL modelo 1 · JBL-1" },
      { role: "assistant", text: "(JBL-2) Parlante JBL modelo 2 · JBL-2" },
      { role: "assistant", text: "(JBL-3) Parlante JBL modelo 3 · JBL-3" },
    ],
  });

  assert.deepEqual(reply.products?.map((product) => product.code), ["JBL-4"]);
});

test("usa memoria para calcular cantidad y precio mayorista", async () => {
  const reply = await answerShopAssistant({
    message: "quiero 12 unidades",
    productContextCode: "AGA-100",
  });

  assert.equal(reply.products?.[0].code, "AGA-100");
  assert.equal(reply.products?.[0].recommendedQuantity, 12);
  assert.ok(containsNormalized(reply.text, "aplica mayorista"));
  assert.ok(containsNormalized(reply.text, "12"));
});

test("acepta una cantidad sola después de una tarjeta de producto", async () => {
  const reply = await answerShopAssistant({
    message: "12",
    productContextCode: "AGA-100",
  });

  assert.equal(reply.products?.[0].code, "AGA-100");
  assert.equal(reply.products?.[0].recommendedQuantity, 12);
  assert.ok(containsNormalized(reply.text, "total estimado"));
});

test("ordena recomendaciones por presupuesto cercano", async () => {
  const reply = await answerShopAssistant({
    message: "quiero audifonos y mi presupuesto es 25 soles",
  });

  assert.equal(reply.products?.[0].code, "AUD-025");
  assert.ok(containsNormalized(reply.text, "más cercana"));
  assert.ok(containsNormalized(reply.text, "S/ 25"));
  assert.ok(!reply.products?.some((product) => containsNormalized(product.name, "teclado")));
});

test("no mezcla audifonos con teclados aunque ambos tengan bluetooth", async () => {
  const reply = await answerShopAssistant({
    message: "busco audifonos bluetooth por 25 soles",
  });

  assert.ok(reply.products?.length);
  assert.ok(reply.products?.every((product) =>
    containsNormalized(product.name, "audifono") || containsNormalized(product.name, "auricular"),
  ));
  assert.ok(!reply.products?.some((product) => containsNormalized(product.name, "teclado")));
});

test("no responde cuando no encuentra el producto solicitado", async () => {
  const reply = await answerShopAssistant({
    message: "necesito un scoter electrico que opciones me recomiendas",
  });

  assert.equal(reply.text, "");
  assert.equal(reply.products, undefined);
});

test("ignora confirmaciones cortas antes de una búsqueda sin resultados", async () => {
  const reply = await answerShopAssistant({ message: "Si hidrolavadoras" });

  assert.equal(reply.text, "");
  assert.equal(reply.products, undefined);
});

test("no responde cuando no hay resultados para una palabra mal escrita", async () => {
  const reply = await answerShopAssistant({
    message: "necesito un scuter",
  });

  assert.equal(reply.text, "");
});

test("corrige errores comunes de escritura antes de buscar", async () => {
  const reply = await answerShopAssistant({
    message: "busco audiphonos",
  });

  assert.ok(reply.products?.some((product) => product.code === "AUD-025"));
});

test("encuentra repetidores WiFi aunque el cliente escriba la consulta con errores", async () => {
  const reply = await answerShopAssistant({
    message: "estoy buscando un repedidor wfi",
  });

  assert.equal(reply.products?.[0].code, "NET-300");
});

test("devuelve una opción verificada de power bank para cargador portátil de 20 whats", async () => {
  const o864: AssistantProductRecord = {
    ...products[0],
    id: "o864",
    slug: "o864-ugreen-20w-power-bank",
    code: "O864",
    name: "UGREEN 20W TWO-WAY FAST CHARGING POWER BANK PURPLE PB312 65590B",
    description: "Batería externa UGREEN.",
    technicalSpecs: "Tipo de producto: Batería externa. Potencia: 20 W.",
    category: "Baterías",
    categoryId: null,
    sourceImageUrl: "https://tiendavirtualsuper.com/uploads/products/erp-o864-a9bcf84ff152.webp",
    unitPrice: 119,
    stockUnits: 4,
  };
  const wallCharger: AssistantProductRecord = {
    ...o864,
    id: "wall-charger-20w",
    code: "WALL-20",
    name: "Cargador USB de pared 20 W",
    description: "Cargador de pared.",
    technicalSpecs: "Potencia: 20 W.",
  };
  const assistant = createShopAssistantService(createMockRepository({
    async searchVisibleProducts(query) {
      return [o864, wallCharger].filter((product) => matchesAllRequiredSearchTerms(product, query));
    },
  }));

  const reply = await assistant({ message: "hola vi un cargador portail de 20 whats precio" });

  assert.equal(reply.products?.[0]?.code, "O864");
  assert.equal(reply.products?.[0]?.outboundImageUrl, o864.sourceImageUrl);
  assert.ok(!reply.products?.some((product) => product.code === "WALL-20"));
});

test("no responde aunque una consulta sin resultados tenga una posible corrección", async () => {
  const reply = await answerShopAssistant({
    message: "busco mause gamer",
  });

  assert.equal(reply.text, "");
});

test("prioriza teclados y evita productos irrelevantes", async () => {
  const reply = await answerShopAssistant({
    message: "tienen teclados",
  });

  assert.ok(reply.products?.length);
  assert.ok(reply.products?.every((product) => containsNormalized(product.name, "teclado")));
  assert.ok(!reply.products?.some((product) => containsNormalized(product.name, "audifono")));
});

test("muestra tablets si el tamaño se describe de forma imprecisa", async () => {
  const tablet: AssistantProductRecord = {
    ...products[0],
    id: "tablet-10",
    slug: "tablet-android-10",
    code: "TAB-010",
    name: "Tablet Android 10 pulgadas",
    description: "Tablet para uso diario.",
    category: "Tablets",
    categoryId: "cat-tablets",
    unitPrice: 570,
    wholesalePrice: null,
    stockUnits: 6,
  };
  const tabletStand: AssistantProductRecord = {
    ...tablet,
    id: "tablet-stand",
    slug: "soporte-tablet",
    code: "SUP-TAB",
    name: "Soporte de tablet",
    category: "Accesorios para tablets",
  };
  const tabletAssistant = createShopAssistantService(createMockRepository({
    async searchVisibleProducts(query) {
      return query === "tablet" ? [tablet, tabletStand] : [];
    },
  }));

  const reply = await tabletAssistant({ message: "busco tablet gigante" });

  assert.equal(reply.text, "Sí, tenemos tablets disponibles.");
  assert.equal(reply.products?.[0]?.code, "TAB-010");
  assert.equal(reply.products?.some((product) => product.code === "SUP-TAB"), false);
  assert.equal(reply.quickActions?.[1]?.href, "/?q=tablet");

  const strictReply = await tabletAssistant({ message: "busco tablet de 32 pulgadas" });
  assert.equal(strictReply.text, "");
  assert.equal(strictReply.products, undefined);
});

test("propone una corrección catalogada antes de cotizar otra familia de producto", async () => {
  const television: AssistantProductRecord = {
    ...products[0],
    id: "tv-32",
    slug: "televisor-32",
    code: "TV-032",
    name: "Televisor Smart 32 pulgadas",
    category: "Televisores",
    unitPrice: 699,
    wholesalePrice: null,
    stockUnits: 4,
  };
  const assistant = createShopAssistantService(createMockRepository({
    async findProductByCode(code) {
      return code === "TV-032" ? television : null;
    },
    async inferProductSearch(query) {
      assert.equal(query, "tablet 32");
      return {
        kind: "clarification",
        interpretations: ["televisor de 32 pulgadas"],
        candidates: [{ code: "TV-032", name: "Televisor Smart 32 pulgadas" }],
        crossFamily: true,
      };
    },
    async searchVisibleProducts() {
      assert.fail("La corrección entre familias debe confirmarse antes de buscar o cotizar");
      return [];
    },
  }));

  const reply = await assistant({ message: "busco tablet de 32" });

  assert.match(reply.text, /Televisor Smart 32 pulgadas/);
  assert.match(reply.text, /¿Es correcto\?/);
  assert.doesNotMatch(reply.text, /busco tablet de 32/i);
  assert.equal(reply.products, undefined);
  assert.equal(reply.contextProductCode, "TV-032");
  assert.equal(reply.meta?.intent, "product_clarification");

  const confirmed = await assistant({ message: "sí", productContextCode: reply.contextProductCode });
  assert.equal(confirmed.products?.[0]?.code, "TV-032");
});

test("continúa con una medida inferida solo cuando el catálogo la respalda", async () => {
  const tablet: AssistantProductRecord = {
    ...products[0],
    id: "tablet-32gb",
    slug: "tablet-32gb",
    code: "TAB-032",
    name: "Tablet Android 10 pulgadas",
    category: "Tablets",
    technicalSpecs: "Almacenamiento 32 GB",
    unitPrice: 599,
    wholesalePrice: null,
    stockUnits: 3,
  };
  const assistant = createShopAssistantService(createMockRepository({
    async inferProductSearch(query) {
      assert.equal(query, "tablet 32");
      return { kind: "resolved", query: "tablet 32 gb", interpretation: "32 GB" };
    },
    async searchVisibleProducts(query) {
      return query === "tablet 32 gb" ? [tablet] : [];
    },
  }));

  const reply = await assistant({ message: "busco tablet de 32" });

  assert.equal(reply.products?.[0]?.code, "TAB-032");
  assert.match(reply.text, /Entendí que te refieres a 32 GB/);
});

test("no ejecuta inferencia de medida para un presupuesto explícito", async () => {
  let inferenceCalls = 0;
  const assistant = createShopAssistantService(createMockRepository({
    async inferProductSearch() {
      inferenceCalls += 1;
      return { kind: "none" };
    },
  }));

  await assistant({ message: "busco tablet con S/ 32" });
  assert.equal(inferenceCalls, 0);
});

test("responde soporte y flujo de compra", async () => {
  const reply = await answerShopAssistant({ message: "como envio mi pedido por messenger" });

  assert.ok(containsNormalized(reply.text, "enviar pedido"));
  assert.ok(containsNormalized(reply.text, settings.supportHours));
  assert.ok(reply.quickActions?.some((action) => action.href === "https://m.me/importacionessuperoficial"));
});

test("prioriza el producto y aclara que un asesor cotiza el delivery", async () => {
  const cooler: AssistantProductRecord = {
    ...products[0],
    id: "cooler-glacier",
    code: "PC31-SQ",
    slug: "cooler-para-laptop-glacier-pc31",
    name: "Cooler para Laptop Glacier 6 en 1",
    category: "Accesorios PC",
    categoryId: null,
    unitPrice: 79,
    stockUnits: 34,
  };
  const assistant = createShopAssistantService(createMockRepository({
    async searchVisibleProducts(query) {
      return [cooler].filter((product) => matchesAllRequiredSearchTerms(product, query));
    },
  }));

  const reply = await assistant({
    message: "Hola, quisiera saber si hacen delivery. Estoy interesada en Cooler para laptop Glacier",
  });

  assert.equal(reply.products?.[0]?.code, "PC31-SQ");
  assert.match(reply.text, /Cooler para Laptop Glacier/i);
  assert.match(reply.text, /costo de delivery.*asesor/i);
});

test("no responde cuando no entiende la consulta", async () => {
  const reply = await answerShopAssistant({ message: "necesito algo rarisimo sin contexto" });

  assert.equal(reply.text, "");
  assert.equal(reply.suggestedPrompts, undefined);
});

test("detecta regalos por temporada y perfil", () => {
  const intent = detectGiftIntent("regalo para mi mama por el dia de la madre");

  assert.equal(intent.isGiftIntent, true);
  assert.equal(intent.season, "mothers_day");
  assert.equal(intent.profile, "mother");
  assert.ok(intent.keywords.includes("lampara"));
});

test("redacta respuesta de regalo con contexto", () => {
  const intent = detectGiftIntent("regalo para mi novio gamer");
  const reply = buildGiftReply(intent, [{ name: "Audifono Bluetooth Basico" }]);

  assert.ok(containsNormalized(reply, "gamer"));
  assert.ok(containsNormalized(reply, "regalo"));
});

test("devuelve palabras clave de regalo sin duplicados", () => {
  const keywords = getGiftKeywords("mother", "mothers_day");

  assert.ok(keywords.includes("lampara"));
  assert.equal(new Set(keywords).size, keywords.length);
});

test("filtra regalos para padre y evita cocina u hogar", async () => {
  const reply = await answerShopAssistant({
    message: "regalo para papá hasta 80 soles",
  });

  const texts = [
    reply.text,
    ...(reply.products ?? []).map((product) => `${product.name} ${product.code} ${product.category ?? ""}`),
  ]
    .join(" ")
    .toLowerCase();

  assert.ok(texts.includes("papá") || texts.includes("papa"));
  assert.ok(!texts.includes("cocina"));
  assert.ok(!texts.includes("hogar"));
});

test("Messenger reconoce la generación de JBL Boombox incluso si se reformula la consulta", async () => {
  const variant = (code: string, name: string, stockUnits = 2): AssistantProductRecord => ({
    ...products[0], id: code, code, name, brand: null, stockUnits, unitPrice: 1650,
  });
  const inventory = [
    variant("3", "PARLANTE JBL BOOMBOX 3 CAMUFLADO", 0),
    variant("4N", "JBL PARLANTE BOOMBOX 4 NEGRO"), variant("4A", "PARLANTE JBL BOOMBOX4 AZUL"),
    variant("40", "JBL BOOMBOX 40"), variant("C", "FUNDA PARA JBL BOOMBOX 3"),
    variant("R", "PARLANTE TIPO JBL BOOMBOX 3"), variant("S", "SQ BOOMSBOX4"),
    { ...variant("F", "JBL BOOMBOX 3"), brand: "Otra" },
    { ...variant("H", "JBL BOOMBOX 4 OCULTO"), isVisible: false },
  ];
  const answer = createSuperBotService({
    answerShopAssistant: createShopAssistantService(createMockRepository({ findBoomboxVariants: async () => inventory })),
    composeLiveReply: async ({ verifiedReply }) => ({ ...verifiedReply, text: "Mira las opciones." }),
  });
  const history: Array<{ role: "assistant" | "user"; text: string }> = [];
  for (const message of ["Jbl bombo 3", "Jbl bombo 4", "Jbl bombox 4", "Parlante jbl"]) {
    const reply = await answer({ message, recentMessages: history, shownProductCodes: ["AUD-040"] });
    if (message.endsWith("3")) {
      assert.match(reply.text, /JBL Boombox 3.*agotado/);
      assert.equal(reply.products, undefined);
    } else {
      assert.match(reply.text, /JBL Boombox 4.*1[,.\s]?650/);
      assert.match(reply.text, /NEGRO.*AZUL/);
      assert.deepEqual(reply.products?.map(p => p.code), ["4N", "4A"]);
    }
    history.push({ role: "user", text: message }, { role: "assistant", text: reply.text });
  }
  const missing = await answer({ message: "JBL Boombox 9", recentMessages: history });
  assert.match(missing.text, /Boombox 9.*disponible en el catálogo/);
  assert.doesNotMatch(missing.text, /agotado/);
  assert.equal(missing.products, undefined);
  const broad = await answer({ message: "Parlante JBL" });
  assert.notEqual(broad.meta?.intent, "exact-model");
  const accessory = await answer({ message: "funda JBL Boombox 4", recentMessages: history });
  assert.notEqual(accessory.meta?.intent, "exact-model");
});
