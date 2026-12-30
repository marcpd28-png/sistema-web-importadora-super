import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { quoteDocumentId, quoteDocumentPath } from "./quote-document";

const bytes = "%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n";
const session = randomUUID();
const number = "P-0011223344";
const code = "O186";
const line = { code, quantity: 2, priceCents: 15500 };
const webOrder = {
  number,
  currency: "S/",
  note: "",
  delivery: "pickup",
  totalCents: 31000,
  subtotalCents: 31000,
  shippingCents: 0,
  items: [{ ...line, mode: "unit", unitsPerBox: null, name: "Original", wholesale: false, lineCents: 31000 }],
};

test("ERP document is issued once, retrievable only in the recipient chat, and shown before payment", async (t) => {
  const { webIdentity } = await import("./web-inbox");
  const { conversationId } = webIdentity(session, "");
  const chat = { channel: "WEB" as const, conversationId };
  const order = {
    orderNumber: number,
    id: "order",
    customerName: "Prueba",
    customerPhone: "",
    deliveryType: "PICKUP",
    status: "PENDING",
    total: 310,
    currencySymbol: "PEN",
    items: [{ code, name: "Original", quantity: 2, unitPrice: 155, total: 310 }],
    astraSale: { conversationId, shippingCents: 0, receiptId: "receipt", requestErpQuote: true, proofs: [] },
  };
  const sheet = {
    id: "astra-payment-order", messageType: "IMAGE", createdAt: new Date(), content: "QR",
    metadata: { paymentSheet: "a".repeat(64) },
  };
  type Message = { id: string; conversationId: string; mediaUrl: string; createdAt: Date };
  const messages = new Map<string, Message>();
  const quotes = new Map<string, Record<string, unknown>>();
  type Filter = { where: { id: string; conversationId?: string } };
  const lookup = ({ where }: Filter) => quotes.get(where.id) ?? null;
  const write = ({ where, data }: Filter & { data: Record<string, unknown> }) => {
    const row = { ...quotes.get(where.id), ...data, updatedAt: new Date() };
    quotes.set(where.id, row);
    return row;
  };
  const db = {
    $queryRaw: () => [{ assignedUserId: "agent", botEnabled: false }],
    $transaction: (fn: (tx: unknown) => unknown) => fn(db),
    storeSettings: { findUnique: () => null },
    shopAssistantLog: { findUnique: () => ({ sessionId: session }) },
    conversation: {
      findUnique: ({ where }: Filter) => where.id === conversationId
        ? { webInboxPhone: "+51900000001", contact: { name: "Prueba", phone: "+51900000001" } }
        : null,
      update: () => ({}),
    },
    order: { findFirst: () => order, findUnique: () => order },
    astraSale: {
      findFirst: ({ where }: Filter) => (where.conversationId === conversationId ? { orderId: order.id } : null),
      findMany: () => [{ ...order.astraSale, orderId: order.id, order }],
    },
    product: {
      findMany: () => [
        {
          id: "product",
          externalId: "3744",
          code,
          name: "Original",
          stockUnits: 10,
          unitPrice: 155,
          wholesalePrice: null,
        },
      ],
    },
    chatMessage: {
      findUnique: ({ where }: Filter) => messages.get(where.id) ?? null,
      findFirst: ({ where }: Filter) => {
        if (where.conversationId !== conversationId) return null;
        if (typeof where.id === "object") return { id: "shop:log:0" };
        if (where.id === "receipt") return { metadata: { webOrder } };
        if (where.id === sheet.id) return sheet;
        return messages.get(where.id) ?? null;
      },
      findMany: () => [sheet, ...messages.values()],
      create: ({ data }: { data: Message }) => {
        const message = { ...data, id: "agent-message" };
        messages.set(message.id, message);
        return message;
      },
      createMany: ({ data: [doc] }: { data: Message[] }) => {
        if (messages.has(doc.id)) return { count: 0 };
        messages.set(doc.id, doc);
        return { count: 1 };
      },
    },
    quote: {
      findUnique: lookup,
      findUniqueOrThrow: lookup,
      update: write,
      updateMany: write,
      create: ({ data }: { data: { id: string } }) => {
        assert(!quotes.has(data.id));
        quotes.set(data.id, { ...data, status: "PENDING", updatedAt: new Date() });
      },
    },
  };
  const saved = global.prismaGlobal;
  global.prismaGlobal = db as unknown as PrismaClient;
  const oldEnv = { ...process.env };
  t.after(() => {
    global.prismaGlobal = saved;
    process.env = oldEnv;
  });
  Object.assign(process.env, {
    FACTURADOR_API_URL: "https://erp.invalid/api",
    FACTURADOR_API_TOKEN: "test",
    FACTURADOR_QUOTATION_PATH: "/quotations",
  });
  let posts = 0,
    pdfReady = false,
    confirmed = true;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(url.host, "erp.invalid");
    if (url.pathname.includes("default-customer")) return Response.json({ data: { id: 1, name: "Generic" } });
    if (url.pathname.includes("customers/records"))
      return Response.json({ data: [{ id: 123, name: "Prueba" }] });
    if (url.pathname === "/api/items/record/3744")
      return Response.json({ data: { id: 3744, internal_id: code, stock: 10 } });
    if (url.pathname === "/api/quotations" && init?.method === "POST") {
      posts++;
      const payload = JSON.parse(String(init.body));
      assert.equal(payload.customer_id, 1, "a nickname must not select a fiscal customer with the same name");
      assert.equal(payload.contact, "Prueba");
      assert.equal(payload.total, 310);
      assert.deepEqual(payload.payments, []);
      return Response.json(
        confirmed ? { success: true, data: { number_full: "COTW-88", external_id: "ref-88" } } : { success: true },
      );
    }
    assert.equal(url.pathname, "/print/quotation/ref-88/a4");
    return new Response(pdfReady ? bytes : "<html>ERP starting</html>");
  });
  const { deskQuoteId, quoteForChat, readQuotePDF } = await import("./erp-quote-document");
  const { registerChatQuote, quoteResult } = await import("./chat-quote-registration");
  const { registerWebOrderQuote } = await import("./web-order-erp-quote");
  const { POST } = await import("../app/api/shop-assistant/order-quote/route");
  const { readWebAgents, sendWebMessage } = await import("./web-chat");
  const { whatsAppPayload } = await import("./ycloud-send");
  const download = (token: string, messageId = "astra-quote-order") =>
    POST(
      new Request("https://shop.invalid/api/shop-assistant/order-quote?pdf=1", {
        method: "POST",
        headers: {
          origin: "https://shop.invalid",
          host: "shop.invalid",
          "x-web-session": token,
          "x-quote-message": messageId,
        },
      }),
    );
  await assert.rejects(readQuotePDF(new Response("%PDF-1.4 incomplete")));
  await assert.rejects(readQuotePDF(new Response(bytes, { headers: { "content-length": "15000000" } })));
  await assert.rejects(registerWebOrderQuote(session, number), /PDF completo/);
  assert.equal(posts, 1);
  assert.equal(messages.size, 0);
  assert.equal((await download(session)).status, 404);
  pdfReady = true;
  await Promise.all([registerWebOrderQuote(session, number), registerWebOrderQuote(session, number)]);
  assert.equal(posts, 1);
  assert.equal(messages.size, 1);
  const [doc, payment] = await readWebAgents(session);
  assert.equal(doc.erpDocument, "COTW-88");
  assert(+doc.createdAt < +payment.createdAt);
  assert.equal(payment.requestErpQuote, false);
  assert.equal((await download(randomUUID())).status, 404);
  const file = await download(session);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("content-type"), "application/pdf");
  assert.match(file.headers.get("content-disposition")!, /Cotizacion-COTW-88.pdf/);
  assert.equal(await file.text(), bytes);
  const items = [line, { ...line, code: "ANOTHER" }];
  assert.equal(deskQuoteId(chat, items), deskQuoteId(chat, items.reverse()));
  const id = deskQuoteId(chat, [line]);
  const url = quoteDocumentPath(id);
  assert.equal(quoteDocumentId(url), id);
  assert.equal(quoteDocumentId("https://other.invalid" + url), undefined);
  assert.equal(await quoteForChat(global.prismaGlobal, { ...chat, conversationId: "other" }, id), null);
  const input = {
    type: "DOCUMENT" as const,
    content: "Cotización ERP COTW-88",
    mediaUrl: url,
    requestId: randomUUID(),
  };
  assert.throws(() => whatsAppPayload(input, "from", "to"));
  const wa = whatsAppPayload(input, "from", "to", undefined, {
    id: "file-88",
    filename: "Cotizacion-COTW-88.pdf",
  });
  assert.deepEqual("document" in wa && wa.document, {
    id: "file-88",
    filename: "Cotizacion-COTW-88.pdf",
    caption: input.content,
  });
  confirmed = false;
  const draft = {
    id,
    customer: { name: "Prueba", phone: "" },
    note: "",
    lines: [{ ...line, tier: "UNIDAD", name: "Original" }],
  };
  for (let i = 0; i < 2; i++) assert.equal(quoteResult(await registerChatQuote(draft)).status, "IN_REVIEW");
  assert.equal(posts, 2, "an ERP reply without a reference must not be posted again");

  confirmed = true;
  const newId = deskQuoteId(chat, [line], Date.now() + 86400000);
  const prepared = await registerChatQuote({ ...draft, id: newId });
  assert.equal(quoteResult(prepared).number, "COTW-88");
  assert.equal((await download(session, "agent-message")).status, 404);
  assert.equal(await quoteForChat(global.prismaGlobal, { ...chat, conversationId: "other" }, newId), null);
  const message = { ...input, mediaUrl: quoteDocumentPath(newId) };
  await assert.rejects(sendWebMessage(conversationId, message, "another-agent"), /Toma/);
  await assert.rejects(sendWebMessage(conversationId, { ...message, content: "Otra" }, "agent"), /no pertenece/);
  const savedMessage = await sendWebMessage(conversationId, message, "agent");
  assert.equal(savedMessage.messageType, "DOCUMENT");
  assert.equal((await download(randomUUID(), savedMessage.id)).status, 404);
  assert.equal(await (await download(session, savedMessage.id)).text(), bytes);
  assert.equal(posts, 3);
});
