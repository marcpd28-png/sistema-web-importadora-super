import assert from "node:assert/strict";
import test from "node:test";

import { createSuperBotService } from "./super-bot";
import { generateSuperBotSimulatorReply } from "./super-bot-simulator-ai";
import { answerWebAssistant } from "./web-assistant";
import { prisma } from "./prisma";
import { buildWhere } from "./store-shared";
import type { Prisma } from "@prisma/client";

const schedule = "De lunes a sábado de 8:00 a. m. a 7:00 p. m. y los domingos de 8:00 a. m. a 8:00 p. m.";
const oldSchedule = "Nuestro horario es de lunes a sábado, de 8:00 a. m. a 7:00 p. m.";
const sundayQuestion = "Se abre los domingo también a qué hora";

test("el horario completo figura en la bienvenida, la consulta general y el seguimiento del domingo", async () => {
  let rewrites = 0;
  const answer = createSuperBotService({
    getSupportHours: async () => schedule,
    getMessengerUrl: async () => "https://m.me/test",
    answerShopAssistant: async () => assert.fail("El horario no necesita buscar productos"),
    composeLiveReply: async () => { rewrites++; return { text: oldSchedule }; },
  });
  for (const message of ["Hola", "catálogo", "¿Cuál es su horario?"]) {
    const reply = await answer({ message, isFirstContact: true });
    assert.ok(reply.text.toLowerCase().includes(schedule.toLowerCase()), reply.text);
    assert.equal(reply.prelude, undefined);
  }
  for (const message of ["Horarios", "¿A qué hora cierran el sábado?", "¿Hasta qué hora atienden hoy?", "¿Abren los lunes?", "¿Qué hora atienden?", "¿Abren todos los días?"]) {
    const reply = await answer({ message });
    assert.equal(reply.meta?.intent, "hours");
    assert.ok(reply.text.toLowerCase().includes(schedule.toLowerCase()), reply.text);
  }
  for (const message of [sundayQuestion, "¿Atienden los domingos?", "y los domingo?", "domingo", "los domingos están abiertos"]) {
    const reply = await answer({ message, recentMessages: [{ role: "assistant", text: oldSchedule }] });
    assert.equal(reply.meta?.intent, "hours");
    assert.match(reply.text, /^Los domingos atendemos de 8:00 a\. m\. a 8:00 p\. m\. De lunes a sábado atendemos de 8:00 a\. m\. a 7:00 p\. m\.$/);
  }
  assert.equal(rewrites, 0);
});

test("si no se puede leer la configuración, el respaldo también incluye el domingo", async () => {
  const answer = createSuperBotService({
    getSupportHours: async () => { throw new Error("Consulta no disponible"); },
    getMessengerUrl: async () => "https://m.me/test",
  });
  const reply = await answer({ message: "¿Cuál es el horario de la tienda?", isFirstContact: true });
  assert.equal(reply.text, "¡Hola! Soy Superbot de Importaciones Super. Atendemos " + schedule.toLowerCase());
});

test("el simulador y la web conservan el horario aunque el historial esté desactualizado", async () => {
  const answer = createSuperBotService({
    getSupportHours: async () => schedule,
    getMessengerUrl: async () => "https://m.me/test",
    answerShopAssistant: async () => ({ text: oldSchedule }),
    composeLiveReply: async () => ({ text: oldSchedule }),
  });
  const input = { message: sundayQuestion, recentMessages: [{ role: "assistant" as const, text: oldSchedule }] };
  let calls = 0;
  const draft = await generateSuperBotSimulatorReply(input, {
    enabled: true, apiKey: "test", getVerifiedReply: answer,
    fetchImpl: async () => { calls++; throw new Error("No reescribir el horario"); },
  });
  const { reply } = await answerWebAssistant(input, [], {
    answer, infer: async () => { calls++; return null; },
    products: async () => assert.fail("No buscar productos"),
  });
  assert.match(draft.text, /domingos atendemos de 8:00 a\. m\. a 8:00 p\. m\./);
  assert.equal(reply.text, draft.text);
  assert.equal(calls, 0);
});

test("respeta cambios guardados y distingue el horario de ventas de garantía, entregas y compras", async () => {
  let hours = schedule;
  const answer = createSuperBotService({
    getSupportHours: async () => hours,
    getMessengerUrl: async () => "https://m.me/test",
    answerShopAssistant: async () => ({ text: "Otra consulta" }),
    composeLiveReply: async input => input.verifiedReply,
  });
  assert.ok((await answer({ message: "horario" })).text.includes(schedule.toLowerCase()));
  hours = "Horario especial de prueba";
  assert.ok((await answer({ message: "¿Y el domingo?" })).text.includes(hours));
  assert.ok((await answer({ message: "Hola", isFirstContact: true })).text.includes(hours));
  assert.match((await answer({ message: "Horario de garantías" })).text, /lunes a viernes, de 9:00 a\. m\. a 5:00 p\. m\./i);
  for (const message of ["¿Hacen envíos los domingos?", "¿A qué hora llega mi pedido?", "Quiero un parlante para el domingo"]) {
    assert.equal((await answer({ message })).text, "Otra consulta");
  }
});

const generatedCatalog = {
  absoluteUrl: "https://tiendavirtualsuper.com/uploads/catalogs/catalogo-parlantes-0123456789abcdef.pdf",
  filename: "catalogo-parlantes-0123456789abcdef.pdf",
  generated: true,
  productCount: 12,
  relativeUrl: "/uploads/catalogs/catalogo-parlantes-0123456789abcdef.pdf",
  sizeBytes: 1_048_576,
};

const generatedCatalogBundle = {
  productCount: 45,
  documents: [
    generatedCatalog,
    {
      ...generatedCatalog,
      absoluteUrl: "https://tiendavirtualsuper.com/uploads/catalogs/catalogo-parlantes-0123456789abcdef-parte-2-de-2.pdf",
      filename: "catalogo-parlantes-0123456789abcdef-parte-2-de-2.pdf",
      relativeUrl: "/uploads/catalogs/catalogo-parlantes-0123456789abcdef-parte-2-de-2.pdf",
      productCount: 21,
    },
  ],
};

const referenceProducts = Array.from({ length: 4 }, (_, index) => ({
  id: `speaker-${index + 1}`, slug: `parlante-jbl-${index + 1}`, code: `JBL-${index + 1}`,
  name: `Parlante JBL ${index + 1}`, description: null, brand: "JBL", category: "Parlantes",
  imageUrl: `/jbl-${index + 1}.jpg`, imageAlt: `Parlante JBL ${index + 1}`,
  unitPrice: `S/ ${100 + index}.00`, unitPriceValue: 100 + index,
  wholesalePrice: null, wholesalePriceValue: null, wholesaleMinQty: 1,
  availabilityLabel: "Disponible", stockUnits: 10, unitsPerBox: null,
}));

test("responde una solicitud de WhatsApp sin reabrir el último producto", async () => {
  const answer = createSuperBotService({
    answerShopAssistant: async () => ({ text: "" }),
  });

  const reply = await answer({ message: "¿Puedes mandarme tu WhatsApp?", productContextCode: "N2100" });

  assert.equal(reply.meta?.intent, "whatsapp-contact");
  assert.match(reply.text, /Kimberlin.*952 778 675/i);
  assert.match(reply.text, /Leydy.*902 567 545/i);
  assert.equal(reply.products, undefined);
});

test("un catálogo específico entrega tres referencias y el enlace filtrado, no un PDF automático", async () => {
  const requests = [
    "Hola catálogo de parlantes",
    "catalogos de parlantes",
    "cata parlantes",
    "catallgos específicos de parlantes",
  ];

  for (const message of requests) {
    let receivedQuery = "";
    const answer = createSuperBotService({
      resolveStorefrontCatalogQuery: async query => query,
      answerShopAssistant: async (input) => {
        receivedQuery = input.message;
        return { text: "Tenemos 7 productos JBL en stock.", products: referenceProducts };
      },
    });

    const reply = await answer({ message });

    assert.equal(receivedQuery, "parlantes", message);
    assert.equal(reply.document, undefined);
    assert.equal(reply.products?.length, 3);
    assert.equal(reply.meta?.intent, "catalog-discovery");
    assert.match(reply.text, /https:\/\/tiendavirtualsuper\.com\/\?q=parlantes&inStock=1/);
    assert.match(reply.text, /¿Deseas que te envíe el catálogo completo en PDF\?/);
  }
});

test("Astra usa la consulta corregida con stock para buscar, enlazar y confirmar el PDF", async t => {
  const product = { ...referenceProducts[0], name: "Parlante grande JBL", isVisible: true, unitPrice: 100, externalCode: null };
  const products = prisma.product;
  const originalFindMany = products.findMany;
  const findMany = t.mock.fn(async (args: Prisma.ProductFindManyArgs) => {
    if (!args.where) return [product];
    const stockUnits = { gt: 0 };
    if (JSON.stringify(args.where) === JSON.stringify({ ...buildWhere("parlantes geandes"), stockUnits })) return [];
    assert.deepEqual(args.where, { ...buildWhere("parlantes grandes"), stockUnits });
    return [product];
  });
  products.findMany = findMany as unknown as typeof originalFindMany;
  t.after(() => { products.findMany = originalFindMany; });
  const answer = createSuperBotService({
    answerShopAssistant: async input => {
      assert.equal(input.message, "parlantes grandes");
      return { text: "Tenemos 7 productos en stock.", products: referenceProducts };
    },
    generateCatalogPdfBundle: async request => {
      assert.deepEqual(request.terms, ["parlantes", "grandes"]);
      return generatedCatalogBundle;
    },
  });
  const message = "Buenas, ¿me mandme el catálogo de parlantes geandes porfa?";
  const reply = await answer({ message });
  const url = "https://tiendavirtualsuper.com/?q=parlantes+grandes&inStock=1";
  assert.ok(reply.text.includes(url));
  assert.equal(reply.quickActions?.[0]?.href, url);
  assert.doesNotMatch(reply.text, /geandes/i);
  assert.equal(findMany.mock.callCount(), 3);
  const pdf = await answer({ message: "Sí", recentMessages: [
    { role: "user", text: message }, { role: "assistant", text: reply.text },
  ] });
  assert.equal(pdf.documents?.length, 2);
});

test("Astra pide una precisión cuando no puede verificar resultados para el enlace", async () => {
  const answer = createSuperBotService({
    resolveStorefrontCatalogQuery: async () => null,
    answerShopAssistant: async () => ({ text: "" }),
  });
  const reply = await answer({ message: "catálogo de parlantes geanzzs" });
  assert.match(reply.text, /confirma.*tipo de producto, la marca o el modelo/i);
  assert.doesNotMatch(reply.text, /https?:/);
  assert.equal(reply.quickActions, undefined);
  assert.equal(reply.products, undefined);
});

test("entrega un bundle completo y ordenado solo después de confirmar el PDF ofrecido", async () => {
  const answer = createSuperBotService({
    generateCatalogPdfBundle: async (request) => {
      assert.deepEqual(request.terms, ["parlantes"]);
      return generatedCatalogBundle;
    },
  });

  const reply = await answer({
    message: "sí",
    recentMessages: [
      { role: "user", text: "catálogo de parlantes" },
      { role: "assistant", text: "¿Deseas que te envíe el catálogo completo en PDF?" },
    ],
  });

  assert.deepEqual(reply.documents?.map((document) => document.filename), generatedCatalogBundle.documents.map((document) => document.filename));
  assert.equal(reply.document?.filename, generatedCatalogBundle.documents[0].filename);
  assert.match(reply.text, /45 productos/i);
  assert.match(reply.text, /2 PDFs/i);
  assert.equal(reply.quickActions?.[0]?.href, generatedCatalogBundle.documents[0].absoluteUrl);
});

test("un pedido de cámaras de seguridad también comienza con catálogo guiado", async () => {
  let receivedRequest: { terms: string[]; source?: string } | undefined;
  const answer = createSuperBotService({
    resolveStorefrontCatalogQuery: async query => query,
    answerShopAssistant: async (input) => {
      receivedRequest = { terms: input.message.split(" ") };
      return { text: "Tenemos 4 productos en stock.", products: referenceProducts };
    },
  });

  const reply = await answer({ message: "Quisiera adquirir cámaras de seguridad" });

  assert.deepEqual(receivedRequest, { terms: ["camaras", "seguridad"] });
  assert.equal(reply.document, undefined);
  assert.equal(reply.meta?.intent, "catalog-discovery");
  assert.match(reply.text, /q=camaras(?:\+|%20)seguridad/);
});

test("envía el catálogo de robots inteligentes con fotos y precios aunque el canal solo muestre texto y adjuntos", async () => {
  const robots = ["EMO1", "EMO2", "Eilik"].map((name, index) => ({ ...referenceProducts[index], name }));
  const findRobots = async (input: { message: string }) => {
    assert.equal(input.message, "robot inteligente");
    return { text: "Tenemos 7 productos en stock.", products: robots };
  };
  const input = { message: "Precios de sus robots con IA como el EMO" };
  const answer = createSuperBotService({
    resolveStorefrontCatalogQuery: async query => query,
    answerShopAssistant: findRobots,
    generateCatalogPdfBundle: async (request) => {
      assert.deepEqual(request.terms, ["robot", "inteligente"]);
      return generatedCatalogBundle;
    },
  });
  const reply = await answer(input);
  assert.equal(reply.meta?.intent, "catalog-pdf");
  assert.deepEqual(reply.documents?.map(doc => doc.url), generatedCatalogBundle.documents.map(doc => doc.absoluteUrl));
  assert.deepEqual(reply.products, robots);
  for (const product of robots) assert.ok(reply.text.includes(`${product.name} — ${product.unitPrice}`));

  const fallback = await createSuperBotService({
    resolveStorefrontCatalogQuery: async query => query,
    answerShopAssistant: findRobots,
    generateCatalogPdfBundle: async () => { throw new Error("No se pudo generar el PDF"); },
  })(input);
  assert.equal(fallback.document, undefined);
  assert.deepEqual(fallback.products, robots);
  assert.match(fallback.text, /q=robot(?:\+|%20)inteligente/);
  for (const product of robots) assert.ok(fallback.text.includes(product.unitPrice));
});

test("no entrega un catálogo parcial cuando el PDF confirmado no cabe", async () => {
  const answer = createSuperBotService({
    resolveStorefrontCatalogQuery: async query => query,
    generateCatalogPdf: async () => {
      throw new Error("PDF demasiado grande");
    },
  });

  const reply = await answer({
    message: "sí",
    recentMessages: [
      { role: "user", text: "catálogo de parlantes" },
      { role: "assistant", text: "¿Deseas que te envíe el catálogo completo en PDF?" },
    ],
  });

  assert.equal(reply.document, undefined);
  assert.equal(reply.documents, undefined);
  assert.match(reply.text, /No pude preparar el catálogo/i);
  assert.match(reply.text, /https:\/\/tiendavirtualsuper\.com\//);
});

test("ofrece alternativas verificadas cuando no hay stock de la potencia exacta", async () => {
  let alternativeQuery = "";
  const answer = createSuperBotService({
    resolveStorefrontCatalogQuery: async query => query.includes("2500w") ? null : query,
    answerShopAssistant: async (input) => {
      alternativeQuery = input.message;
      if (input.message.includes("2500w")) return { text: "", products: [] };
      return {
        text: "Tenemos alternativas.",
        products: [{
          id: "cp600", slug: "ecoflow-delta-3-max", code: "CP600", name: "Estación de Energía EcoFlow Delta 3 Max 2400 W", description: null,
          brand: "EcoFlow", category: "Estaciones de energía", imageUrl: "/cp600.jpg", imageAlt: "EcoFlow Delta 3 Max",
          unitPrice: "S/ 6,999.00", unitPriceValue: 6999, wholesalePrice: null, wholesalePriceValue: null,
          wholesaleMinQty: 1, availabilityLabel: "Disponible", stockUnits: 2, unitsPerBox: null,
        }],
      };
    },
    composeLiveReply: async () => {
      throw new Error("Las alternativas verificadas no deben reescribirse.");
    },
  });

  const reply = await answer({ message: "Me podría mostrar el catálogo de estaciones de energía de 2500 watts y sus costos" });

  assert.equal(alternativeQuery, "estaciones energia");
  assert.equal(reply.document, undefined);
  assert.equal(reply.products?.[0]?.code, "CP600");
  assert.match(reply.text, /No tenemos una opción disponible.*2500w/i);
  assert.equal(reply.quickActions?.[0]?.href, "https://tiendavirtualsuper.com/?q=estaciones+energia&inStock=1");
});

test("el catálogo general inicial entrega la bienvenida aprobada", async () => {
  let composeCalls = 0;
  const answer = createSuperBotService({
    answerShopAssistant: async () => {
      throw new Error("El catálogo general no debe pasar por una búsqueda de productos.");
    },
    composeLiveReply: async () => {
      composeCalls += 1;
      throw new Error("Los enlaces aprobados del catálogo general no deben reescribirse.");
    },
  });

  for (const message of ["catálogo", "catálogo general", "Quiero el catálogo completo, por favor", "catalgo virtual"]) {
    const reply = await answer({ message, isFirstContact: true });
    assert.equal(reply.meta?.intent, "catalog-link", message);
    assert.match(reply.text, /^👋💙 ¡Hola! Soy Superbot de Importaciones Super\./, message);
    assert.match(reply.text, /Generar mi pedido.*Enviar pedido/, message);
    assert.match(reply.text, /Kimberlin — Mayor y cajón: 960 890 271/, message);
    assert.match(reply.text, /Dayana — Solo por unidad: 973735781/, message);
    assert.match(reply.text, /tiktok\.com\/@super_importaciones/, message);
    assert.match(reply.text, /https:\/\/tiendavirtualsuper\.com\/catalogo/, message);
    assert.match(reply.text, /https:\/\/tiendavirtualsuper\.com\b/, message);
    assert.deepEqual(reply.quickActions?.map((action) => action.label), ["📚 Ver catálogos"], message);
    assert.equal(reply.videos, undefined, message);
  }
  assert.equal(composeCalls, 0);

  const repeatReply = await answer({ message: "catálogo", isFirstContact: false });
  assert.doesNotMatch(repeatReply.text, /IMPORTACIONES SUPER/, "no debe volver a saludar en una conversación existente");
  assert.equal(repeatReply.videos, undefined);
  assert.deepEqual(repeatReply.quickActions?.map((action) => action.label), ["📚 Ver catálogos"]);
});

test("una primera consulta de producto recibe bienvenida antes de la atención personalizada", async () => {
  const answer = createSuperBotService({
    answerShopAssistant: async () => ({ text: "Tenemos parlantes disponibles.", products: [] }),
    composeLiveReply: async (input) => input.verifiedReply,
  });

  const reply = await answer({ message: "tiene parlantes", isFirstContact: true });

  assert.match(reply.prelude ?? "", /Soy Superbot de Importaciones Super/);
  assert.match(reply.prelude ?? "", /Kimberlin — Mayor y cajón: 960 890 271/);
  assert.equal(reply.text, "Tenemos parlantes disponibles.");
});

test("un saludo del día siguiente retoma el último producto consultado", async () => {
  const answer = createSuperBotService({
    answerShopAssistant: async () => {
      throw new Error("El saludo de continuación no debe hacer una búsqueda nueva.");
    },
  });

  const reply = await answer({
    message: "hola",
    recentMessages: [
      { role: "user", text: "Busco audífonos JBL" },
      { role: "assistant", text: "Te compartí opciones disponibles." },
    ],
  });

  assert.equal(reply.meta?.intent, "continuation");
  assert.match(reply.text, /continuar con la consulta de Audifonos Jbl/i);
});

test("uses the configured Messenger URL when Superbot needs an adviser", async () => {
  const answer = createSuperBotService({
    answerShopAssistant: async () => ({ text: "" }),
    getMessengerUrl: async () => "https://m.me/atencion-configurada",
  });

  const reply = await answer({ message: "horario" });

  assert.equal(reply.quickActions?.[0]?.href, "https://m.me/atencion-configurada");
});

test("responde la garantía como política y no como una búsqueda de ofertas", async () => {
  let composerCalled = false;
  const answer = createSuperBotService({
    answerShopAssistant: async () => {
      throw new Error("Una pregunta de garantía no debe buscar productos.");
    },
    composeLiveReply: async () => {
      composerCalled = true;
      throw new Error("La política de garantía no debe reescribirse.");
    },
  });

  const reply = await answer({
    message: "¿Tiene garantía?",
    productContextCode: "GAME-STICK-ULTRA-X2",
    recentMessages: [{ role: "user", text: "Quiero el Game Stick Ultra X2" }],
  });

  assert.equal(composerCalled, false);
  assert.equal(reply.products, undefined);
  assert.match(reply.text, /^✅ Sí, todos nuestros productos cuentan con garantía/i);
  assert.match(reply.text, /30 días o más, según la marca/i);
  assert.match(reply.text, /Lunes a viernes, de 9:00 a\. m\. a 5:00 p\. m\./i);
});

test("responde amablemente una duda sobre los 30 días con el contexto de garantía", async () => {
  const answer = createSuperBotService({
    answerShopAssistant: async () => {
      throw new Error("El seguimiento de garantía no debe buscar un producto nuevo.");
    },
    composeLiveReply: async () => {
      throw new Error("La política de garantía debe conservar su respuesta verificada.");
    },
  });

  const reply = await answer({
    message: "¿Solo 30 días?",
    recentMessages: [
      {
        role: "assistant",
        text: "✅ Sí, todos nuestros productos cuentan con garantía por falla de fábrica.\n\n🛡️ Políticas de garantía\n⏳ Garantía por falla de fábrica: 30 días o más, según la marca.",
      },
    ],
  });

  assert.equal(reply.meta?.intent, "warranty-duration-follow-up");
  assert.match(reply.text, /entendemos tu preocupación/i);
  assert.match(reply.text, /30 días son el plazo mínimo/i);
  assert.match(reply.text, /algunas marcas ofrecen una cobertura mayor/i);
  assert.doesNotMatch(reply.text, /no pude identificar/i);
});

test("prioriza tarjetas visuales y deja solo una pregunta breve después", async () => {
  const answer = createSuperBotService({
    answerShopAssistant: async () => ({
      text: "Esta respuesta extensa no debe acompañar las tarjetas.",
      products: [
        {
          id: "p-1", slug: "parlante-1", code: "PAR-1", name: "Parlante 1", description: "Descripción extensa.",
          brand: null, category: "Audio", imageUrl: "/producto.jpg", imageAlt: "Parlante 1",
          unitPrice: "S/ 99.00", unitPriceValue: 99, wholesalePrice: null, wholesalePriceValue: null,
          wholesaleMinQty: 1, availabilityLabel: "Disponible", stockUnits: 4, unitsPerBox: null,
        },
        {
          id: "p-2", slug: "parlante-2", code: "PAR-2", name: "Parlante 2", description: "Otra descripción.",
          brand: null, category: "Audio", imageUrl: "/producto-2.jpg", imageAlt: "Parlante 2",
          unitPrice: "S/ 129.00", unitPriceValue: 129, wholesalePrice: null, wholesalePriceValue: null,
          wholesaleMinQty: 1, availabilityLabel: "Disponible", stockUnits: 2, unitsPerBox: null,
        },
      ],
      channelActions: [{ kind: "show-more", label: "Ver más opciones", message: "Muéstrame más opciones" }],
    }),
  });

  const reply = await answer({ message: "Busco parlantes" });

  assert.equal(reply.products?.length, 2);
  assert.equal(reply.text, "Mira las opciones. ¿Cuál buscas o quieres ver más?");
});

test("conserva la respuesta verificada cuando un producto incluye delivery", async () => {
  let composerCalled = false;
  const answer = createSuperBotService({
    answerShopAssistant: async () => ({
      text: "Cooler Glacier disponible. El costo de delivery a tu zona lo cotiza un asesor.",
      products: [{
        id: "pc31", slug: "cooler-glacier", code: "PC31-SQ", name: "Cooler para Laptop Glacier", description: null,
        brand: null, category: "Accesorios PC", imageUrl: "/cooler.jpg", imageAlt: "Cooler Glacier",
        unitPrice: "S/ 79.00", unitPriceValue: 79, wholesalePrice: null, wholesalePriceValue: null,
        wholesaleMinQty: 1, availabilityLabel: "Disponible", stockUnits: 34, unitsPerBox: null,
      }],
    }),
    composeLiveReply: async () => {
      composerCalled = true;
      throw new Error("La IA no debe reescribir la política de delivery.");
    },
  });

  const reply = await answer({ message: "¿Hacen delivery del Cooler para laptop Glacier?" });

  assert.equal(composerCalled, false);
  assert.equal(reply.products?.[0]?.code, "PC31-SQ");
  assert.match(reply.text, /costo de delivery.*asesor/i);
});

test("conserva una cotización calculada aunque incluya la tarjeta del producto", async () => {
  const quote = "La mejor opción es Parlante 1. Ya aplica mayorista: S/ 79.00 c/u. Total estimado por 3: S/ 237.00.";
  const answer = createSuperBotService({
    answerShopAssistant: async () => ({
      text: quote,
      contextProductCode: "PAR-1",
      products: [{
        id: "p-1", slug: "parlante-1", code: "PAR-1", name: "Parlante 1", description: null,
        brand: null, category: "Audio", imageUrl: "/producto.jpg", imageAlt: "Parlante 1",
        unitPrice: "S/ 99.00", unitPriceValue: 99, wholesalePrice: "S/ 79.00", wholesalePriceValue: 79,
        wholesaleMinQty: 3, availabilityLabel: "Disponible", stockUnits: 4, unitsPerBox: null,
      }],
    }),
    composeLiveReply: async (input) => input.verifiedReply,
  });

  const reply = await answer({ message: "3", productContextCode: "PAR-1" });

  assert.equal(reply.text, quote);
  assert.doesNotMatch(reply.text, /carrito|drawer/i);
});

test("una confirmación frente al siguiente lote conserva la búsqueda y avanza solo el siguiente lote", async () => {
  let receivedMessage = "";
  const answer = createSuperBotService({
    answerShopAssistant: async (input) => {
      receivedMessage = input.message;
      return {
        text: "Aquí van 2 más. ¿Quieres ver el siguiente lote?",
        products: [
          { id: "p-6", slug: "jbl-6", code: "JBL-6", name: "Parlante JBL 6", description: null, brand: "JBL", category: "Parlantes", imageUrl: "/6.jpg", imageAlt: "Parlante JBL 6", unitPrice: "S/ 1", unitPriceValue: 1, wholesalePrice: null, wholesalePriceValue: null, wholesaleMinQty: 1, availabilityLabel: "Disponible", stockUnits: 3, unitsPerBox: null },
          { id: "p-7", slug: "jbl-7", code: "JBL-7", name: "Parlante JBL 7", description: null, brand: "JBL", category: "Parlantes", imageUrl: "/7.jpg", imageAlt: "Parlante JBL 7", unitPrice: "S/ 1", unitPriceValue: 1, wholesalePrice: null, wholesalePriceValue: null, wholesaleMinQty: 1, availabilityLabel: "Disponible", stockUnits: 3, unitsPerBox: null },
        ],
      };
    },
  });

  const reply = await answer({
    message: "Sí, quiero verlos",
    shownProductCodes: ["JBL-1", "JBL-2", "JBL-3", "JBL-4", "JBL-5"],
    recentMessages: [
      { role: "user", text: "Hola, ¿tienen parlantes JBL?" },
      { role: "assistant", text: "Aquí van 5 más. ¿Quieres ver el siguiente lote?" },
    ],
  });

  assert.equal(receivedMessage, "Muéstrame más opciones");
  assert.deepEqual(reply.products?.map((product) => product.code), ["JBL-6", "JBL-7"]);
  assert.doesNotMatch(reply.text, /precio|jbl-6/i);
});

test("al interesarse por un producto informa pagos y entrega a un asesor", async () => {
  const answer = createSuperBotService({
    answerShopAssistant: async () => {
      throw new Error("Una selección no debe repetir la búsqueda de catálogo.");
    },
    getMessengerUrl: async () => "https://m.me/atencion-configurada",
  });

  const reply = await answer({ message: "Me interesa ese producto" });

  assert.match(reply.text, /Yape Empresa, Plin.*BCP o Interbank/i);
  assert.doesNotMatch(reply.text, /culqi|tarjeta/i);
  assert.match(reply.text, /asesor continuará/i);
  assert.equal(reply.quickActions?.[0]?.href, "https://m.me/atencion-configurada");
  assert.equal(reply.meta?.intent, "payment");
});

test("una consulta sin coincidencia pide el nombre o código sin detener la automatización", async () => {
  const answer = createSuperBotService({
    answerShopAssistant: async () => ({ text: "" }),
  });

  const reply = await answer({ message: "busco algo rarisimo" });

  assert.match(reply.text, /nombre o código/i);
  assert.equal(reply.meta?.intent, "product_clarification");
  assert.equal(reply.meta?.handoffAfterReply, undefined);
});

test("una imagen sin texto recibe acuse sin pausar Superbot", async () => {
  const answer = createSuperBotService({
    answerShopAssistant: async () => {
      throw new Error("Una imagen sin texto no debe buscar ni cotizar productos.");
    },
    getMessengerUrl: async () => "https://m.me/atencion-configurada",
  });

  const reply = await answer({ message: "", hasAttachments: true });

  assert.match(reply.text, /recibí tu archivo o imagen/i);
  assert.equal(reply.meta?.intent, "attachment-human-assistance");
  assert.equal(reply.meta?.handoffAfterReply, undefined);
  assert.equal(reply.quickActions, undefined);
});

test("una imagen validada identifica solo una tarjeta verificada del catálogo", async () => {
  const answer = createSuperBotService({
    matchProductImage: async (imageDataUrl) => {
      assert.match(imageDataUrl, /^data:image\/jpeg;base64,/);
      return {
        status: "matched",
        productIsSellable: true,
        confidence: 0.94,
        reason: null,
        product: {
          id: "p-jbl-go4", slug: "jbl-go-4", code: "JBL-GO4", name: "Parlante JBL GO 4", description: null,
          brand: "JBL", category: "Parlantes", imageUrl: "/jbl-go4.jpg", imageAlt: "Parlante JBL GO 4",
          unitPrice: "S/ 199.00", unitPriceValue: 199, wholesalePrice: null, wholesalePriceValue: null,
          wholesaleMinQty: 1, availabilityLabel: "Disponible", stockUnits: 8, unitsPerBox: null,
        },
      };
    },
    composeLiveReply: async (input) => input.verifiedReply,
  });

  const reply = await answer({ message: "", hasAttachments: true, imageDataUrl: "data:image/jpeg;base64,/9j/" });
  assert.equal(reply.meta?.intent, "image-match");
  assert.equal(reply.products?.[0]?.code, "JBL-GO4");
  assert.match(reply.text, /identifiqué parlante jbl go 4/i);
});

test("una petición explícita de asesor confirma la derivación", async () => {
  const answer = createSuperBotService({
    answerShopAssistant: async () => ({ text: "" }),
  });

  const reply = await answer({ message: "quiero hablar con un asesor" });

  assert.match(reply.text, /derivo a un asesor/i);
  assert.equal(reply.meta?.intent, "human-assistance");
  assert.equal(reply.meta?.handoffAfterReply, true);
});

test("entrega el estado confiable de primer contacto y la respuesta verificada al compositor en vivo", async () => {
  let received: { isFirstContact?: boolean; message: string; history?: number; verifiedText: string } | undefined;
  const answer = createSuperBotService({
    answerShopAssistant: async () => ({ text: "Producto verificado." }),
    composeLiveReply: async (input) => {
      received = {
        isFirstContact: input.isFirstContact,
        message: input.message,
        history: input.recentMessages?.length,
        verifiedText: input.verifiedReply.text,
      };
      return { ...input.verifiedReply, text: "Respuesta breve." };
    },
  });

  const reply = await answer({
    message: "Busco un producto",
    isFirstContact: true,
    recentMessages: [{ role: "user", text: "Hola" }],
  });

  assert.deepEqual(received, {
    isFirstContact: true,
    message: "Busco un producto",
    history: 1,
    verifiedText: "Producto verificado.",
  });
  assert.equal(reply.text, "Respuesta breve.");
});

test("un pedido de PDF recupera la categoría exacta del último ofrecimiento", async () => {
  const offer = "🛍️ https://tiendavirtualsuper.com/?q=tv+box&inStock=1\n¿Deseas que te envíe el catálogo completo en PDF?";
  const answer = createSuperBotService({ generateCatalogPdfBundle: async request => {
    assert.deepEqual(request.terms, ["tv", "box"]);
    return generatedCatalogBundle;
  } });
  for (const message of ["PDF por favor", "Sí", "Envíame el PDF"]) {
    const reply = await answer({ message, shownProductCodes: ["O437"], recentMessages: [
      { role: "assistant", text: "¿Quieres ver el siguiente lote?" }, { role: "assistant", text: offer },
    ] });
    assert.equal(reply.documents?.length, generatedCatalogBundle.documents.length);
  }
});

test("EILIK y elik con una pregunta de precio no se convierten en catálogo de robots", async () => {
  const exact = { ...referenceProducts[0], name: "Robot Eilik", code: "N2448" };
  const answer = createSuperBotService({ answerShopAssistant: async input => {
    assert.match(input.message, /Eilik/);
    assert.equal(input.productContextCode, null);
    return { text: "Robot Eilik — S/ 1599", contextProductCode: exact.code, products: [exact] };
  } });
  for (const message of ["EILIK cuanto esta", "precio del robot elik"]) {
    const reply = await answer({ message, productContextCode: "OTRO" });
    assert.match(reply.text, /Eilik.*1599/);
    assert.equal(reply.documents, undefined);
  }
});

test("una aclaración escrita después de la foto muestra los modelos de cámara tipo foco y sus precios", async () => {
  const card = { ...referenceProducts[0], code: "N579", name: "Foco cámara de seguridad IC-8177", unitPrice: "S/ 55.00" };
  const answer = createSuperBotService({ answerShopAssistant: async input => {
    assert.deepEqual(input, { message: "foco camara" });
    return { text: "", products: [card] };
  } });
  const reply = await answer({ message: "Es focoo camara", recentMessages: [{ role: "assistant", text: "No pude identificar el producto con seguridad." }] });
  assert.match(reply.text, /cámaras tipo foco.*\n.*IC-8177.*55\.00/);
  assert.equal(reply.products?.[0].code, "N579");
});

test("sí por favor no acepta una oferta de PDF anterior a un nuevo tema", async () => {
  const answer = createSuperBotService({ answerShopAssistant: async () => ({ text: "Seguimos con el nuevo tema." }), generateCatalogPdfBundle: async () => { throw Error("Oferta antigua"); } });
  const history = [{ role: "user", text: "Catálogo de robots" }, { role: "assistant", text: "¿Deseas que te envíe el catálogo completo en PDF?" }] as const;
  for (const turn of [{ role: "user", text: "Mejor quiero una cámara" }, { role: "assistant", text: "¿Quieres hablar con una asesora?" }] as const) {
    const reply = await answer({ message: "sí por favor", recentMessages: [...history, turn] });
    assert.equal(reply.text, "Seguimos con el nuevo tema.");
    assert.equal(reply.documents, undefined);
  }
});
