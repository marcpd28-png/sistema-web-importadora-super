import { registerTestContact } from "./web-contact.fixture";
import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { mkdtemp, readdir, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { POST } from "../app/api/shop-assistant/photo/route";
import { POST as askWeb } from "../app/api/shop-assistant/route";
import { GET as webHistory } from "../app/api/shop-assistant/history/route";
import { downloadIncoming } from "./astra-media-files";
import { randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { createShopAssistantLog } from "./shop-assistant-log";
import { webIdentity } from "./web-inbox";
import { readWebAgents } from "./web-chat";
import { batchDigest } from "./astra-conversation";
import { currentBatch, verifiedText, recoverPending, dispatchVerified, deliveryIO } from "./astra-dispatch";
import { currentOptions, identities } from "./astra-catalog-retrieval";
import { deliveryPhotos } from "./astra-product-delivery";
import { loadCatalogIdentities } from "./catalog-query";
import { defaults } from "./astra-policy";
import { resolveSales } from "./astra-sales-resolution";
import { inquiryDigest, reelQuestion } from "./astra-sales-context";
import { catalogPhotoUrls } from "./telegram-product-image";
import { reviewThread, runDraft } from "./astra-review";
import { draftServices } from "./whatsapp-draft";
import { webChatSale } from "./web-chat-sales";
import { webCatalogInboxMessages } from "./web-catalog";
import type { AstraDraft } from "@prisma/client";
import type { Turn } from "./whatsapp-draft";
const url = new URL(process.env.DATABASE_URL || "file:///unset");
const isolated = url.hostname === "127.0.0.1" && url.searchParams.get("schema") === "dispatch_test";
test("Messenger conserva la captura del Reel al preguntar el precio y comprueba el inventario al enviar",
  { skip: !isolated }, async t => {
    const reel = { id: randomUUID(), code: "O979", name: '(O979) BLACKVIEW EXTENSOR DE PANTALLA DCM6 14"' };
    const similar = { id: randomUUID(), code: "PC401", name: 'SQ EXTENSOR DE PANTALLA PARA LAPTOP PARA 2 PANTALLAS DE 14" (COD. S2)' };
    const localImageUrl = "/uploads/products/extensor-s2.webp";
    await prisma.product.createMany({ data: [
      { ...reel, slug: randomUUID(), isVisible: false, stockUnits: 0, unitPrice: 859 },
      { ...similar, slug: randomUUID(), isVisible: true, stockUnits: 30, unitPrice: 950 },
    ] });
    t.after(async () => {
      await prisma.product.deleteMany({ where: { id: { in: [reel.id, similar.id] } } });
      await prisma.$disconnect();
    });
    const now = Date.now();
    const price: Turn = {
      id: "2", content: "Cuanto cuesta", senderType: "CUSTOMER", direction: "INBOUND",
      messageType: "TEXT", status: "sent", createdAt: new Date(now - 10_000),
    };
    const turns: Turn[] = [price, {
      ...price, id: "1", content: "El cliente compartió una imagen", media: { kind: "image", id: "file" },
      createdAt: new Date(now - 14_000),
    }];
    const resolve = (model = "", match: typeof reel | null = reel) =>
      resolveSales("MESSENGER", "chat", turns, defaults, {
        identities: loadCatalogIdentities, currentOptions,
        observePhoto: async () => ({ category: "other", model, sku: "", noun: "extensor", reel: match }),
      });
    const result = await resolve();
    assert.ok(result);
    const ev = { ...result.evidence, batchDigest: inquiryDigest(turns, 6, result.evidence) };
    const job = { channel: "MESSENGER", conversationId: "chat", messageId: "2" };
    assert.equal(currentBatch(job, turns, new Date(now - 20_000), ev, 6, now), price.content);
    assert.equal(currentBatch(job, [price], new Date(now - 20_000), ev, 6, now), undefined);
    assert.match(result.text, /DCM6.+agotado/);
    assert.doesNotMatch(result.text, /PC401|950|859|S\//);
    assert.deepEqual(ev.products, []);
    assert.equal(await verifiedText(ev, defaults, price.content), result.text);
    await prisma.product.update({ where: { id: similar.id }, data: { localImageUrl } });
    const offer = await resolve();
    assert.ok(offer);
    assert.match(offer.text, /DCM6.+agotado\. 😔\nComo alternativa.+PC401.+950/);
    assert.doesNotMatch(offer.text, /859/);
    const photo = catalogPhotoUrls(similar.code, { localImageUrl })[0];
    assert.deepEqual(offer.evidence.products.map(p => [p.code, p.photo]), [[similar.code, photo]]);
    assert.deepEqual(await deliveryPhotos(offer.evidence, defaults, price.content, offer.text), [{ code: similar.code, url: photo }]);
    assert.deepEqual(await deliveryPhotos(offer.evidence, defaults, "Precio sin foto", offer.text), []);
    const text = await resolveSales("MESSENGER", "chat", [{ ...price, content: "Precio del O979" }], defaults, {
      identities: loadCatalogIdentities, currentOptions, observePhoto: async () => null,
    });
    assert.match(text?.text || "", /PC401.+950/);
    await prisma.product.update({ where: { id: similar.id }, data: { unitPrice: 920 } });
    assert.match(await verifiedText(offer.evidence, defaults, price.content) ?? "", /PC401.+920/);
    await prisma.product.update({ where: { id: similar.id }, data: { stockUnits: 0 } });
    assert.equal(await verifiedText(offer.evidence, defaults, price.content), undefined);
    await prisma.product.update({ where: { id: similar.id }, data: { stockUnits: 3 } });
    await prisma.product.update({ where: { id: reel.id }, data: { isVisible: true, stockUnits: 2 } });
    assert.equal(await verifiedText(offer.evidence, defaults, price.content), undefined);
    assert.equal(await verifiedText(ev, defaults, price.content), undefined);
    const active = await resolve();
    assert.ok(active);
    assert.deepEqual(active.evidence.products.map(p => p.code), ["O979"]);
    assert.match(active.text, /DCM6.+859/);
    await prisma.product.update({ where: { id: reel.id }, data: { unitPrice: 810 } });
    assert.match(await verifiedText(active.evidence, defaults, price.content) ?? "", /DCM6.+810/);
    assert.equal((await resolve("SCM6"))?.text, reelQuestion);
    assert.equal((await resolve("", null))?.text, reelQuestion);
    assert.equal((await resolve("", { ...reel, id: similar.id }))?.text, reelQuestion);
    await prisma.product.update({ where: { id: reel.id }, data: { stockUnits: 0 } });
    assert.equal(await verifiedText(active.evidence, defaults, price.content), undefined);
  });

test(
  "Astra distingue la entrega web, Messenger y la aprobación exclusiva de WhatsApp",
  { skip: !isolated },
  async (t) => {
    const receivedAt = new Date(Date.now() - 8_000),
      start = new Date(Date.now() - 18_000);
    await prisma.astraDeliveryChannel.createMany({
      data: ["WEB", "MESSENGER"].map((channel) => ({ channel, enabledFrom: start })),
    });
    t.after(async () => {
      await prisma.$disconnect();
    });
    let sends = 0,
      paused = false,
      newArrival = false,
      timeout = false;
    const turn: Turn = {
      id: "105",
      content: "Catálogo",
      senderType: "CUSTOMER",
      direction: "INBOUND",
      status: "sent",
      createdAt: receivedAt,
      messageType: "TEXT",
    };
    function draft(channel: string, conversationId: string, latest: Turn = turn) {
      return {
        channel,
        conversationId,
        messageId: latest.id,
        receivedAt,
        policyRevision: 1,
        state: "ready",
        text: "NO COPIAR",
        attempts: 1,
        dueAt: receivedAt,
        updatedAt: receivedAt,
        createdAt: receivedAt,
        evidence: {
          history: 0,
          batchDigest: batchDigest([latest]),
          catalogRequested: true,
          products: [],
          writer: "a",
          reason: "b",
        },
      } as AstraDraft;
    }
    const io: typeof deliveryIO = {
      upload: async () => assert.fail("Sin imágenes en una petición de catálogo"),
      enabled: async () => true,
      policy: async () => ({ config: defaults, revision: 1, date: null }),
      read: async (target) =>
        target.channel === "WEB" ? reviewThread(target, 6) : [newArrival ? { ...turn, id: "106" } : turn],
      conversation: async (id) => {
        const inbox = {
          id: "304",
          inboxId: "402",
          channel: "messenger",
          lastIncomingMessageAt: receivedAt.toISOString(),
          inbox: { name: "qa" },
        };
        return {
          conversation: {
            id,
            botEnabled: !paused,
            contactInboxes: [inbox],
            messages: [
              {
                id: "105",
                messageType: "incoming",
                text: turn.content,
                contactInboxId: inbox.id,
                createdAt: receivedAt.toISOString(),
                deletedAt: null,
                sendError: null,
              },
            ],
          },
          inbox,
        };
      },
      post: async (_, __, text) => {
        sends++;
        assert.match(text, /Enviar pedido/);
        assert.doesNotMatch(text, /NO COPIAR/);
        if (timeout) throw Error("timeout");
        return {
          id: "991",
          messageType: "outgoing",
          text,
          contactInboxId: "304",
          createdAt: new Date().toISOString(),
          deletedAt: null,
          sendError: null,
        };
      },
      author: async () => "Astra",
    };
    await dispatchVerified(draft("WHATSAPP", "123"), io);
    await dispatchVerified({ ...draft("MESSENGER", "213"), receivedAt: new Date(+start - 1) }, io);
    assert.equal(await prisma.astraDispatch.count(), 0);
    await Promise.all([
      dispatchVerified(draft("MESSENGER", "222"), io),
      dispatchVerified(draft("MESSENGER", "222"), io),
    ]);
    assert.equal(sends, 1);
    paused = true;
    await dispatchVerified(draft("MESSENGER", "223"), io);
    paused = false;
    newArrival = true;
    await dispatchVerified(draft("MESSENGER", "224"), io);
    newArrival = false;
    assert.equal(sends, 1);
    timeout = true;
    await assert.rejects(dispatchVerified(draft("MESSENGER", "225"), io), /timeout/);
    await dispatchVerified(draft("MESSENGER", "225"), io);
    assert.equal(sends, 2);
    assert.equal(await prisma.astraDispatch.count({ where: { state: "unknown" } }), 1);
    for(const [message,keep] of [["Robot mascota con IA",true],["Quiero hablar con una asesora",false]] as const){
      const sessionId=randomUUID(),id=webIdentity(sessionId,"").conversationId;
      await registerTestContact(sessionId);
      await createShopAssistantLog({sessionId,userMessage:message});
      const [latest]=(await reviewThread({channel:"WEB",conversationId:id,messageId:""},6))!;
      await prisma.chatMessage.update({where:{id:latest.id},data:{createdAt:receivedAt}});
      await prisma.conversation.update({where:{id},data:{botEnabled:true,lastMessageAt:receivedAt,status:"REQUIERE_ASESOR"}});
      const pending=draft("WEB",id,latest);
      pending.evidence={products:[],writer:"",reason:"",history:6,batchDigest:"desactualizado"};
      await dispatchVerified(pending,io);
      assert.equal((await prisma.conversation.findUniqueOrThrow({where:{id}})).botEnabled,keep);
      assert.equal((await readWebAgents(sessionId)).length,0);
    }
    for (const takeover of [false, true]) {
      const sessionId = randomUUID(),
        id = webIdentity(sessionId, "").conversationId;
      await registerTestContact(sessionId);
      await createShopAssistantLog({ sessionId, userMessage: "Catálogo" });
      const [latest] = (await reviewThread({ channel: "WEB", conversationId: id, messageId: "" }, 6))!;
      await prisma.chatMessage.update({ where: { id: latest.id }, data: { createdAt: receivedAt } });
      if (takeover)
        await prisma.conversation.update({ where: { id }, data: { botEnabled: false, status: "ATENDIENDO" } });
      await dispatchVerified(draft("WEB", id, latest), io);
      await dispatchVerified(draft("WEB", id, latest), io);
      const history = await readWebAgents(sessionId);
      assert.equal(history.length, takeover ? 0 : 1);
      if (!takeover) assert.match(history[0].text, /Generar mi pedido/);
    }
  },
);
test(
  "La foto web es privada, idempotente y solo se consulta desde la conversación original",
  { skip: !isolated },
  async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), "astra-private-"));
    const original = process.env.WEB_VOICE_DIR;
    process.env.WEB_VOICE_DIR = dir;
    t.after(async () => {
      if (original === undefined) delete process.env.WEB_VOICE_DIR;
      else process.env.WEB_VOICE_DIR = original;
      for (const f of await readdir(dir)) await unlink(path.join(dir, f));
      await rmdir(dir);
      await prisma.$disconnect();
    });
    const session = randomUUID(),
      key = randomUUID(),
      conversationId = webIdentity(session, "").conversationId;
    await registerTestContact(session);
    const png = await sharp({ create: { width: 240, height: 220, channels: 3, background: "blue" } })
      .png()
      .toBuffer();
    const send = (origin: string) =>
      POST(
        new Request("https://qa.test/api/shop-assistant/photo", {
          method: "POST",
          headers: {
            host: "qa.test",
            origin,
            "content-type": "image/png",
            "x-web-session": session,
            "x-web-request-id": key,
          },
          body: new Uint8Array(png),
        }),
      );
    assert.equal((await send("https://other.test")).status, 403);
    for (let i = 0; i < 2; i++) assert.equal((await send("https://qa.test")).status, 200);
    const history = (await reviewThread({ channel: "WEB", conversationId, messageId: "" }, 6))!;
    assert.equal(history.length, 1);
    const latest = history[0];
    assert.equal(latest.media?.kind, "image");
    const context = {
      channel: "WEB" as const,
      conversationId,
      messageId: latest.id,
      source: { id: latest.id, media: latest.media! },
      caption: "",
      message: "",
      recentMessages: [],
    };
    assert.equal((await sharp(await downloadIncoming(context)).metadata()).format, "jpeg");
    await assert.rejects(
      downloadIncoming({ ...context, conversationId: webIdentity(randomUUID(), "").conversationId }),
    );
    await assert.rejects(downloadIncoming({ ...context, source: { ...context.source, id: "spoof" } }));
  },
);
test(
  "Solo recupera el último pendiente web, sin reintentar Messenger, WhatsApp ni entregas inciertas",
  { skip: !isolated },
  async (t) => {
    const then = new Date(Date.now() - 28_000);
    // Enable even the excluded channels so a missing join cannot hide an unsafe retry.
    const channels = ["WEB", "MESSENGER", "WHATSAPP"];
    const previous = await prisma.astraDeliveryChannel.findMany({ where: { channel: { in: channels } } });
    const enabledFrom = new Date(Date.now() - 60_000);
    const prefix = "qa-retry-" + randomUUID() + "-";
    const scope = { conversationId: { startsWith: prefix } };
    t.after(async () => {
      await prisma.astraDispatch.deleteMany({ where: scope });
      await prisma.astraDraft.deleteMany({ where: scope });
      const added = channels.filter(channel => !previous.some(row => row.channel === channel));
      await prisma.astraDeliveryChannel.deleteMany({ where: { channel: { in: added } } });
      for (const row of previous) await prisma.astraDeliveryChannel.update({
        where: { channel: row.channel }, data: { enabledFrom: row.enabledFrom },
      });
      await prisma.$disconnect();
    });
    for (const channel of channels) await prisma.astraDeliveryChannel.upsert({
      where: { channel }, create: { channel, enabledFrom }, update: { enabledFrom },
    });
    const inputs = [
      "deferred",
      "unknown",
      "accepted",
      "sending",
      "partial",
      "older",
      "failed",
      "whatsapp",
      "messenger",
      "paused",
      "before",
    ];
    for (const label of inputs) {
      const key = {
        channel: label === "whatsapp" ? "WHATSAPP" : label === "messenger" ? "MESSENGER" : "WEB",
        conversationId: prefix + label,
        messageId: "900",
      };
      const receivedAt = label === "before" ? new Date(Date.now() - 70_000) : then;
      const state = ["failed", "whatsapp", "messenger"].includes(label) ? "failed" : "ready";
      await prisma.astraDraft.create({ data: { ...key, state, receivedAt, attempts: 1 } });
      if (state === "ready")
        await prisma.astraDispatch.create({
          data: {
            ...key,
            state: label === "older" || label === "before" ? "deferred" : label === "paused" ? "review" : label,
            createdAt: then,
            updatedAt: then,
          },
        });
      if (label === "older")
        await prisma.astraDraft.create({
          data: { ...key, messageId: "901", state: "ready", receivedAt: new Date(), attempts: 1 },
        });
    }
    const counts = await Promise.all([recoverPending(), recoverPending()]);
    assert.equal(counts[0] + counts[1], 2);
    const pending = await prisma.astraDraft.findMany({
      where: { ...scope, state: "pending" },
      orderBy: { conversationId: "asc" },
    });
    assert.deepEqual(pending.map(d => [d.channel, d.conversationId.slice(prefix.length), d.messageId]), [
      ["WEB", "deferred", "900"], ["WEB", "failed", "900"],
    ]);
    const retry = await prisma.astraDispatch.findFirstOrThrow({ where: { conversationId: prefix + "deferred" } });
    assert.equal(retry.state, "regenerated-2");
    assert.equal(await recoverPending(), 0);
  },
);

test(
  "Adjunta la foto al precio mayorista, vuelve a verificar el chat y evita duplicados",
  { skip: !isolated },
  async (t) => {
    const then = new Date(Date.now() - 10_000);
    const item = {
      id: randomUUID(),
      slug: randomUUID(),
      name: "Cámara para niños multimedia",
      category: "Cámaras infantiles",
      code: "CA324",
      localImageUrl: "/uploads/products/camara-prueba.png",
      isVisible: true,
      stockUnits: 20,
      unitPrice: 45,
      wholesalePrice: 36,
      wholesaleMinQty: 3,
    };
    await prisma.product.create({ data: item });
    t.after(async () => {
      await prisma.product.delete({ where: { id: item.id } });
      await prisma.$disconnect();
    });
    const inbound = (id: string, content: string): Turn => ({
      id,
      content,
      direction: "INBOUND",
      senderType: "CUSTOMER",
      messageType: "TEXT",
      createdAt: then,
      status: "sent",
    });
    const turns: Turn[] = [
      inbound("304", "De los modelos disponibles por favor"),
      inbound("303", "Me envía fotos"),
      { ...inbound("302", "Cámara infantil (CA324)"), direction: "OUTBOUND", senderType: "AGENT" },
      inbound("301", "Cámara de niña x mayor"),
    ];
    const result = await resolveSales("MESSENGER", "9100", turns, defaults);
    assert.ok(result);
    assert.equal(result.evidence.products[0].photo, catalogPhotoUrls(item.code, item)[0]);
    const job = {
      channel: "MESSENGER",
      conversationId: "9100",
      messageId: "304",
      state: "ready",
      attempts: 1,
      receivedAt: then,
      policyRevision: 0,
      evidence: { ...result.evidence, batchDigest: inquiryDigest(turns, 6, result.evidence) },
    } as unknown as AstraDraft;
    let pause = false,
      uploads = 0,
      posts = 0;
    const io: typeof deliveryIO = {
      enabled: async () => true,
      policy: async () => ({ config: defaults, revision: 0, date: null }),
      read: async () => turns,
      upload: async (code, url) => {
        assert.equal(code, item.code);
        assert.equal(url, result.evidence.products[0].photo);
        uploads++;
        return { path: "qa.jpg", name: "qa.jpg", mimeType: "image/jpeg", size: 3456, url: "https://qa.test/qa.jpg" };
      },
      conversation: async (id) => {
        const inbox = {
          id: "7",
          channel: "messenger",
          inboxId: "9",
          lastIncomingMessageAt: then.toISOString(),
          inbox: { name: "qa" },
        };
        return {
          conversation: {
            id,
            botEnabled: !pause,
            contactInboxes: [inbox],
            messages: [
              {
                id: "304",
                contactInboxId: "7",
                text: turns[0].content,
                createdAt: then.toISOString(),
                messageType: "incoming",
                deletedAt: null,
                sendError: null,
              },
            ],
          },
          inbox,
        };
      },
      post: async (_id, _inbox, body, _key, media) => {
        posts++;
        assert.match(body, /36.00/);
        assert.match(body, /108.00/);
        assert.equal(media?.mimeType, "image/jpeg");
        return {
          id: "306",
          contactInboxId: "7",
          text: body,
          messageType: "outgoing",
          createdAt: new Date().toISOString(),
          deletedAt: null,
          sendError: null,
        };
      },
      author: async () => "Astra",
    };
    await Promise.all([dispatchVerified(job, io), dispatchVerified(job, io)]);
    assert.equal(uploads, 1);
    assert.equal(posts, 1);
    pause = true;
    await dispatchVerified({ ...job, conversationId: "9101" }, io);
    assert.equal(uploads, 2);
    assert.equal(posts, 1);
    pause = false;
    await prisma.product.update({ where: { id: item.id }, data: { stockUnits: 0 } });
    await dispatchVerified({ ...job, conversationId: "9102" }, io);
    assert.equal(uploads, 2);
    assert.equal(posts, 1);
    await dispatchVerified({ ...job, channel: "WHATSAPP" }, io);
    assert.equal(uploads, 2);
  },
);

test("WEB aclara consultas con fotos sin duplicados ni envío tras una pausa o un cambio", {skip: !isolated}, async t => {
  const channel = "WEB" as const;
  const since = new Date(Date.now() - 600_000);
  await prisma.astraDeliveryChannel.upsert({where:{channel},create:{channel,enabledFrom:since},update:{enabledFrom:since}});
  const io = {...deliveryIO, enabled:async()=>true, policy:async()=>({config:defaults,revision:0,date:null})};
  t.mock.method(draftServices,"enabled",async()=>true);
  t.mock.method(draftServices,"compose",async ({verifiedReply}:Parameters<typeof draftServices.compose>[0])=>verifiedReply);
  t.mock.method(globalThis,"fetch",async()=>{throw Error("Sin red en las pruebas")});
  await prisma.storeSettings.upsert({where:{id:1},create:{id:1,botMasterSwitch:true},update:{botMasterSwitch:true}});
  t.after(async()=>{await prisma.$disconnect()});
  await t.test("Publica fichas sin pies ni cotización y respeta el SKU exacto y el orden", async t => {
    const jbl = ["O894-NEGRO", "O399-NEGRO", "O278-NEGRO"];
    const requested = ["BT454.", "AU212", "BT201", "BT20"];
    const products = [...jbl, ...requested, "BT454"].map((code, i) => ({
      code, slug: `qa-gallery-${i}`, name: i < jbl.length ? `Parlante JBL Modelo ${i}` : `Audífono de prueba ${i}`,
      brand: i < jbl.length ? "JBL" : null, isVisible: true, stockUnits: 20 - i,
      unitPrice: 199 + i, wholesalePrice: 150 + i,
      localImageUrl: `/uploads/products/qa-gallery-${i}.webp`,
    }));
    for (const [code, name] of [["QASC10", "Scooter eléctrico"], ["QADR10", "Drone con cámara"], ["GALERIA-ZETA", "Accesorio de prueba"]]) {
      products.push({code, name, slug:code.toLowerCase(), brand:null, isVisible:true, stockUnits:5,
        unitPrice:100, wholesalePrice:90, localImageUrl:`/uploads/products/${code.toLowerCase()}.webp`});
    }
    await prisma.product.createMany({ data: products });
    t.after(async () => { await prisma.product.deleteMany({where:{code:{in:products.map(p=>p.code)}}}); });
    const sessionId = randomUUID();
    const conversationId = webIdentity(sessionId, "").conversationId;
    await registerTestContact(sessionId);
    async function ask(userMessage: string, galleryCodes?: string[], productQuestionCode?: string) {
      if (galleryCodes) {
        const accepted = await askWeb(new Request("https://example.invalid/api/shop-assistant", {method:"POST",
          body:JSON.stringify({message:userMessage,context:{sessionId},galleryCodes})}));
        assert.equal(accepted.status, 200);
      } else await createShopAssistantLog({sessionId, userMessage, productQuestionCode});
      const inbound = await prisma.chatMessage.findFirstOrThrow({where:{conversationId, direction:"INBOUND"}, orderBy:{createdAt:"desc"}});
      assert.equal(await webChatSale(conversationId, inbound.id, inbound.createdAt), true);
      const rows = await prisma.chatMessage.findMany({where:{conversationId, direction:"OUTBOUND", createdAt:{gt:inbound.createdAt}},
        orderBy:[{createdAt:"asc"},{id:"asc"}]});
      return {inbound, inbox:webCatalogInboxMessages(rows),
        customer:(await readWebAgents(sessionId)).filter(m => +new Date(m.createdAt) > +inbound.createdAt)};
    }
    const browse = await ask("Parlante jbl");
    const imageCodes = (turn: Awaited<ReturnType<typeof ask>>) => turn.inbox.filter(m => m.messageType === "IMAGE")
      .map(m => (m.metadata as {productCode:string}).productCode);
    assert.deepEqual(imageCodes(browse), jbl);
    assert.ok(browse.inbox.every(m => m.messageType === "IMAGE" && m.content === ""));
    assert.ok(browse.customer.length > 0 && browse.customer.every(m => !m.text));
    const price = await ask("Me indica el precio");
    assert.match(price.customer.map(m=>m.text).join("\n"), /S\/ 199\.00/);
    const { verifiedPhotos, lockWebPhotoStock } = await import("./astra-sales-photos");
    const pending = await verifiedPhotos(["BT454."], prisma, {photoRequest:true});
    assert.equal(pending.length, 1);
    await prisma.product.update({where:{code:"BT454."},data:{stockUnits:0}});
    assert.equal(await prisma.$transaction(tx => lockWebPhotoStock(tx, pending)), false);
    const single = await ask("Muéstrame la foto de BT454.");
    assert.deepEqual(imageCodes(single), ["AU212", "BT201"]);
    assert.match(single.customer[0]?.text ?? "", /BT454\..*agotado.*😔[\s\S]*AU212.*203\.00[\s\S]*BT201.*204\.00/);
    assert.doesNotMatch(single.customer[0]?.text ?? "", /202\.00/);
    const photos = await ask("Muéstrame las fotos de BT454., AU212, BT201, BT20");
    assert.deepEqual(imageCodes(photos), requested.slice(1));
    assert.match(photos.customer[0]?.text ?? "", /BT454\..*agotado.*😔/);
    await prisma.product.update({where:{code:"BT454."},data:{isVisible:false,stockUnits:0}});
    await prisma.product.update({where:{code:"AU212"},data:{stockUnits:0,unitPrice:0,localImageUrl:null,imageUrl:"/uploads/products/qa-gallery-4.webp"}});
    const partial = await ask("¿Envíame fotos de bt454., AU212, BT201 y BT20?");
    assert.deepEqual(imageCodes(partial), ["BT201", "BT20"]);
    const note = partial.inbox.find(m => m.messageType === "TEXT")?.content;
    assert.match(note ?? "", /BT454\..*AU212.*agotados.*😔/);
    const unavailable = await ask("Fotos de BT454.");
    assert.deepEqual(imageCodes(unavailable), ["BT201", "BT20"]);
    assert.match(unavailable.customer[0]?.text ?? "", /agotado.*😔/);
    const selected = await ask("Muéstrame las fotos de AU212 y BT454.", ["AU212", "BT454."]);
    const label = "Quiero ver las fotos de los 2 modelos seleccionados.";
    assert.equal(selected.inbound.content, label);
    assert.deepEqual(selected.inbound.metadata, {galleryCodes:["AU212", "BT454."]});
    assert.deepEqual(imageCodes(selected), ["BT201", "BT20"]);
    assert.match(selected.customer[0]?.text ?? "", /agotados.*😔/);
    const history = await webHistory(new Request("https://example.invalid/api/shop-assistant/history", {
      headers:{"x-web-session":sessionId},
    }));
    const { messages } = await history.json();
    assert.equal(messages.filter((m:{role:string}) => m.role === "user").at(-1)?.text, label);
    const letterSku = await ask("Fotos de galeria-zeta");
    assert.deepEqual(imageCodes(letterSku), ["GALERIA-ZETA"]);
    await prisma.product.createMany({data:[
      {code:"N2589",slug:"qa-fan-2589",name:'(N2589) VENTILADOR 3 EN 1 DE 18" CON CONTROL REMOTO FS50-1845'},
      {code:"N2530",slug:"qa-fan-2530",name:'(N2530) VENTILADOR 18" AB-72412'},
    ].map(p=>({...p,isVisible:false,stockUnits:0,unitPrice:150,localImageUrl:"/uploads/products/"+p.code+".webp"}))});
    t.after(async()=>{await prisma.product.deleteMany({where:{slug:{in:["qa-fan-2589","qa-fan-2530"]}}});});
    const fans = await ask("Tienes ventiladores 3 en 1 de 18 pulgadas");
    assert.deepEqual(imageCodes(fans), []);
    assert.match(fans.customer[0]?.text ?? "", /agotado.*😔/);
    const sold = await ask("Tienes stock de N2530");
    assert.deepEqual(imageCodes(sold), []);
    assert.match(sold.customer[0]?.text ?? "", /agotado.*😔/);
    assert.doesNotMatch(sold.customer[0]?.text ?? "", /S\//);
    const substitutes = [
      {code:"N2590", name:"VENTILADOR DE PIE CON MOTOR DC INNOS", unitPrice:149},
      {code:"N540", name:"VENTILADOR INDUSTRIAL DE 18” – 5 ASPAS", unitPrice:169, technicalSpecs:"Montaje: pared, mesa y pedestal"},
      {code:"QA90", name:"VENTILADOR DE PIE 18”", unitPrice:110, localImageUrl:null},
      {code:"QA91", name:"VENTILADOR DE CARRO 18”", unitPrice:29},
    ].map(p=>({slug:"qa-stock-"+p.code,isVisible:true,stockUnits:3,localImageUrl:"/uploads/products/"+p.code+".webp",...p}));
    await prisma.product.createMany({data:substitutes});
    t.after(async()=>{await prisma.product.deleteMany({where:{slug:{in:substitutes.map(p=>p.slug)}}});});
    for (const query of ["Tienes ventiladores 3 en 1 de 18 pulgadas", "Fotos de N2589", "¿Tienes stock de N2530?"]) {
      const reply = await ask(query);
      assert.deepEqual(imageCodes(reply), ["N540","N2590"], query);
      const text = reply.customer[0]?.text ?? "";
      assert.match(text, /agotado.*😔[\s\S]*alternativas.*stock[\s\S]*N540.*S\/ 169\.00[\s\S]*N2590.*S\/ 149\.00/i);
      assert.ok(text.includes(query.match(/N\d+/)?.[0] ?? "N2530"));
      assert.doesNotMatch(text, /150\.00|QA90|QA91/);
      assert.equal(reply.inbox[0]?.content, text);
    }
    const mixed = await ask("Fotos de N2589 y N2590");
    assert.deepEqual(imageCodes(mixed), ["N2590","N540"]);
    assert.match(mixed.customer[0]?.text ?? "", /N2589.*agotado[\s\S]*N2590.*149\.00[\s\S]*alternativa[\s\S]*N540.*169\.00/);
    const oldCard = await ask("¿Qué potencia tiene?", undefined, "N2589");
    assert.deepEqual(imageCodes(oldCard), ["N540","N2590"]);
    assert.match(oldCard.customer[0]?.text ?? "", /N2589.*agotado[\s\S]*N540.*169\.00/);
    const textOnly = await ask("Solo texto, sin fotos", undefined, "N2589");
    assert.deepEqual(imageCodes(textOnly), []);
    assert.match(textOnly.customer[0]?.text ?? "", /N2589.*agotado/);
    const { requestedGallery } = await import("./astra-sales-photos");
    const offer = await requestedGallery(["N2530"], prisma, 2);
    assert.equal(await prisma.$transaction(tx => lockWebPhotoStock(tx, offer.photos, offer.check)), true);
    await prisma.product.update({where:{code:"N540"},data:{unitPrice:175}});
    assert.equal(await prisma.$transaction(tx => lockWebPhotoStock(tx, offer.photos, offer.check)), false);
    await prisma.product.update({where:{code:"N540"},data:{stockUnits:0}});
    const refreshed = await ask("Fotos de N2530");
    assert.deepEqual(imageCodes(refreshed), ["N2590"]);
    assert.match(refreshed.customer[0]?.text ?? "", /N2530.*agotado[\s\S]*N2590.*149\.00/);
    const beforeRestock = await requestedGallery(["N2530"], prisma, 2);
    await prisma.product.update({where:{code:"N2530"},data:{stockUnits:2}});
    assert.equal(await prisma.$transaction(tx => lockWebPhotoStock(tx, beforeRestock.photos, beforeRestock.check)), false);
    const hidden = await ask("Fotos de N2530");
    assert.deepEqual(imageCodes(hidden), []);
    assert.doesNotMatch(hidden.customer[0]?.text ?? "", /agotado/);
    await prisma.product.update({where:{code:"N2530"},data:{stockUnits:2,isVisible:true}});
    assert.deepEqual(imageCodes(await ask("Tienes ventiladores 3 en 1 de 18 pulgadas")), ["N2530"]);
    for (const [request, code] of [["Tienes scooter?", "QASC10"], ["Drones", "QADR10"], ["Parlante jbl", jbl[0]]]) {
      const gallery = await ask(request);
      assert.equal(imageCodes(gallery)[0], code);
      assert.ok(gallery.inbox.every(m => m.messageType === "IMAGE" && m.content === ""));
    }
  });
  await t.test("Un segundo saludo en el mismo chat no repite la presentación de Superbot", async () => {
    const sessionId = randomUUID();
    const conversationId = webIdentity(sessionId, "").conversationId;
    await registerTestContact(sessionId);
    for (let i = 0; i < 2; i++) {
      await createShopAssistantLog({sessionId, userMessage:"Hola"});
      const newest = { conversationId, direction:"INBOUND" as const };
      const last = await prisma.chatMessage.findFirstOrThrow({where:newest,orderBy:{createdAt:"desc"}});
      const receivedAt = new Date(Date.now() - (i === 0 ? 9000 : 7000));
      if (i === 1) await prisma.chatMessage.updateMany({where:{conversationId,direction:"OUTBOUND"},
        data:{createdAt:new Date(+receivedAt-1000)}});
      await prisma.chatMessage.update({where:{id:last.id},data:{createdAt:receivedAt}});
      const target = {channel,conversationId,messageId:last.id};
      const thread = (await reviewThread(target,12))!;
      const evidence = {products:[],writer:"Verificado",reason:"Saludo",history:12};
      await dispatchVerified({...target,receivedAt,dueAt:receivedAt,policyRevision:0,state:"ready",attempts:1,
        text:"",evidence:{...evidence,batchDigest:inquiryDigest(thread,12,evidence)}}, io);
    }
    const replies = await readWebAgents(sessionId);
    assert.equal(replies.filter(r => /Soy Superbot/.test(r.text)).length, 1);
    assert.match(replies.at(-1)?.text ?? "", /^Aquí estoy\./);
  });
  await t.test("En el chat web el aviso del EMO Go Home se conserva con o sin fotos", async t => {
    const testId = randomUUID().slice(0, 8);
    const models = ["EMO1", "Looi", "EMO Go Home"].map((model, index) => ({
      code: `QAEM${index}-${testId}`, slug: `qa-emo-${index}-${testId}`, name: `Mini robot inteligente ${model}`,
      category: "Robots de compañía", unitPrice: 290 + index, isVisible: true, stockUnits: 4,
      imageUrl: `/uploads/products/qa-robot-${index}.webp`, localImageUrl: `/uploads/products/qa-robot-${index}.webp`,
    }));
    const codes = models.map(model => model.code);
    await prisma.product.createMany({ data: models.slice(0, 2) });
    t.after(async () => { await prisma.product.deleteMany({where:{code:{in:codes}}}); });
    async function ask(userMessage: string, sessionId = randomUUID()) {
      const conversationId = webIdentity(sessionId, "").conversationId;
      await registerTestContact(sessionId);
      await createShopAssistantLog({sessionId, userMessage});
      const message = await prisma.chatMessage.findFirstOrThrow({where:{conversationId, direction:"INBOUND"}, orderBy:{createdAt:"desc"}});
      assert.ok(await webChatSale(conversationId, message.id, message.createdAt));
      return (await readWebAgents(sessionId)).filter(reply => +new Date(reply.createdAt) >= +message.createdAt);
    }
    const sessionId = randomUUID();
    const withPhotos = await ask("El emo go home", sessionId);
    const warning = withPhotos.find(reply => !reply.catalogPhoto);
    assert.match(warning?.text ?? "", /^No tengo stock confirmado de EMO Go Home\. Estas son alternativas/);
    assert.equal(warning?.photoOnly, false);
    assert.equal(withPhotos.filter(reply => reply.catalogPhoto).length, 2);
    const prices = await ask("Me indica el precio", sessionId);
    assert.match(prices.findLast(reply => !reply.catalogPhoto)?.text ?? "", /EMO1.*290\.00/);
    await prisma.product.updateMany({where:{code:{in:codes}},data:{stockUnits:0}});
    const withoutAlternatives = await ask("¿Tienen stock del EMO Go Home?");
    assert.match(withoutAlternatives[0]?.text ?? "", /^No tengo stock confirmado de EMO Go Home\./);
    await prisma.product.create({data:{...models[2], stockUnits:0}});
    assert.match((await ask("Stock del EMO Go Home"))[0]?.text ?? "", /^EMO Go Home está agotado\./);
    await prisma.product.update({where:{code:codes[2]},data:{stockUnits:4}});
    const available = (await ask("Precio del EMO Go Home")).find(reply => !reply.catalogPhoto);
    assert.match(available?.text ?? "", /EMO Go Home.*292\.00/);
    assert.doesNotMatch(available!.text, /No tengo stock|agotado/);
  });
  await t.test("Corrige el enlace con el catálogo actual aunque Astra guardó la lista antes del alta", async t => {
    // Reproduce a newly published SKU during the catalog cache lifetime.
    await identities();
    const code = "QA-PARLANTE-" + randomUUID().slice(0, 8);
    const imageUrl = "/uploads/products/parlante-grande-prueba.webp";
    const product = await prisma.product.create({data:{code, slug:code.toLowerCase(), name:"Parlante BT grande",
      category:"Parlantes", isVisible:true, stockUnits:3, unitPrice:99, imageUrl, localImageUrl:imageUrl}});
    t.after(async () => { await prisma.product.delete({where:{id:product.id}}); });
    const ask = async (userMessage: string) => {
      const sessionId = randomUUID(), { conversationId, externalId } = webIdentity(sessionId, "");
      t.after(async () => {
        await prisma.astraCheckout.deleteMany({ where: { channel, conversationId } });
        await prisma.chatContact.deleteMany({ where: { channel, externalId } });
        await prisma.shopAssistantLog.deleteMany({ where: { sessionId } });
      });
      await registerTestContact(sessionId);
      await createShopAssistantLog({ sessionId, userMessage });
      const message = await prisma.chatMessage.findFirstOrThrow({ where: { conversationId, direction: "INBOUND" } });
      const deliver = () => webChatSale(conversationId, message.id, message.createdAt);
      await Promise.all([deliver(), deliver()]);
      return (await readWebAgents(sessionId)).filter(m => !m.photoOnly);
    };
    const [answer, ...duplicates] = await ask("parlantes geandes");
    assert.equal(duplicates.length, 0);
    assert.ok(answer.text.endsWith("https://tiendavirtualsuper.com/?q=parlantes+grandes&inStock=1"), answer.text);
    const photo = catalogPhotoUrls(code, product)[0];
    assert.ok(photo);
    assert.deepEqual((await ask("parlantes grandes")).map(m => m.catalogPhoto), [photo]);
    await prisma.product.update({ where: { id: product.id }, data: { stockUnits: 0 } });
    for (const question of ["parlantes geandes", "parlantes grandes"]) {
      const replies = await ask(question);
      assert.equal(replies.length, 1);
      assert.equal(replies[0].catalogPhoto, undefined);
      assert.doesNotMatch(replies[0].text, /https?:\/\//);
    }
    // The accent is absent from the search query and the slug contains only
    // the SKU. A verified gallery photo is still usable without a public link.
    await prisma.product.update({ where: { id: product.id }, data: { name: "Parlante inalámbrico", stockUnits: 1 } });
    const recovered = await ask("parlantes inalambrcios");
    assert.deepEqual(recovered.map(m => m.catalogPhoto), [photo]);
    assert.equal(recovered[0].galleryFilter, "atributo|parlante|inalambricos");
  });
  await t.test("Pregunta escrita, sin conexión a OpenAI, reintento concurrente", async()=>{
    const sessionId=randomUUID(), conversationId=webIdentity(sessionId,"").conversationId;
    await registerTestContact(sessionId);
    await createShopAssistantLog({sessionId,userMessage:"Buenos días precio de la maquina dispensador de hielo"});
    const message=await prisma.chatMessage.findFirstOrThrow({where:{conversationId}});
    const deliver=()=>webChatSale(conversationId,message.id,message.createdAt);
    await Promise.all([deliver(),deliver()]);
    const replies=await readWebAgents(sessionId);
    assert.equal(replies.length,1);
    assert.match(replies[0].text,/dispensador.*hielo/);
    assert.equal(await prisma.astraSale.count({where:{conversationId}}),0);
  });
  for (const mode of ["precio","dos fotos","comprobante","asesor","nuevo mensaje","foto eliminada","pago","pausa"]) {
    await t.test(mode, async()=>{
      const sessionId=randomUUID(), conversationId=webIdentity(sessionId,"").conversationId;
      await registerTestContact(sessionId);
      const multiple=mode==="dos fotos";
      const texts=multiple ? ["Buenos días","Tienes los días probuctos"] :
        ["Precio","Del dispensador de hielo","Buenos días","Deseo el precio"];
      for(const userMessage of texts) await createShopAssistantLog({sessionId,userMessage});
      const receivedAt=new Date(Date.now()-9000);
      for(const [i,content] of texts.entries()) {
        await prisma.chatMessage.updateMany({where:{conversationId,content},data:{
          createdAt:new Date(+receivedAt-(texts.length-i-1)*50000)}});
      }
      const photoId=()=>"shop:photo-"+randomUUID().replaceAll("-","").repeat(2)+":0";
      const photo=photoId();
      const ids=multiple?[photo,photoId()]:[photo];
      await prisma.chatMessage.createMany({data:ids.map((id,i)=>({id,conversationId,
        content:"Foto de producto",senderType:"CUSTOMER" as const,direction:"INBOUND" as const,
        messageType:"IMAGE" as const,createdAt:new Date(+receivedAt-(multiple?60000:200000)+i*1000)}))});
      await prisma.conversation.update({where:{id:conversationId},data:{lastMessageAt:receivedAt,botEnabled:true,status:"REQUIERE_ASESOR"}});
      const last=await prisma.chatMessage.findFirstOrThrow({where:{conversationId},orderBy:{createdAt:"desc"}});
      const target={conversationId,channel,messageId:last.id};
      const thread=(await reviewThread(target,12))!;
      const evidence={products:[],writer:"Respaldo",reason:"Consulta de disponibilidad",history:12};
      let job:AstraDraft={...target,receivedAt,dueAt:receivedAt,policyRevision:0,state:"ready",attempts:1,
        text:"NO COPIAR",evidence:{...evidence,batchDigest:inquiryDigest(thread,12,evidence)}};
      if(mode==="precio" || multiple) {
        assert.equal(await webChatSale(conversationId,last.id,receivedAt),false);
        const pending=await prisma.astraDraft.create({data:{...target,receivedAt,state:"running",attempts:1}});
        await runDraft(pending);
        job=await prisma.astraDraft.findUniqueOrThrow({where:{channel_conversationId_messageId:target}});
        assert.equal(job.state,"ready");
      }
      if(mode==="comprobante")await prisma.astraProof.create({data:{...target,id:randomUUID(),messageId:photo,
        attachmentId:photo,receivedAt,kind:"IMAGE"}});
      if(mode==="asesor")await prisma.astraHandoff.create({data:{channel,conversationId,id:randomUUID(),kind:"technical"}});
      if(mode==="pausa")await prisma.conversation.update({where:{id:conversationId},data:{botEnabled:false}});
      if(mode==="pago")await prisma.chatMessage.updateMany({where:{conversationId,content:"Precio"},data:{content:"Ya pagué por Yape"}});
      if(mode==="nuevo mensaje")await createShopAssistantLog({sessionId,userMessage:"Espera"});
      const reader=mode==="foto eliminada" ? {...io,read:async (...args:Parameters<typeof reviewThread>)=>{
        const snapshot=await reviewThread(...args);
        await prisma.chatMessage.update({where:{id:photo},data:{status:"deleted"}});
        return snapshot;
      }} : io;
      await Promise.all([dispatchVerified(job,reader),dispatchVerified(job,reader)]);
      const replies=await readWebAgents(sessionId);
      if(mode==="precio"||multiple){
        assert.equal(replies.length,1);
        assert.match(replies[0].text,multiple?/fotos/i:/hielo/i);
        assert.doesNotMatch(replies[0].text,/NO COPIAR|S\/|pedido confirmado/);
      }else assert.equal(replies.length,0);
      assert.equal(await prisma.astraSale.count({where:{conversationId}}),0);
    });
  }
});
