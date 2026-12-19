import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { AstraDraft } from "@prisma/client";
import { prisma } from "./prisma";
import { currentBatch, deliveryIO, dispatchVerified, verifiedText } from "./astra-dispatch";
import { channels, defaults, type AstraChannel, type Evidence } from "./astra-policy";
import { deliveryPhotos } from "./astra-product-delivery";
import { modelQuestion } from "./astra-sales-context";
import { suggestionItems } from "./astra-suggestion";
import { catalogPhotoCode } from "./telegram-product-image";
import { draftServices, whatsappDraft, type Turn } from "./whatsapp-draft";

const url = new URL(process.env.DATABASE_URL || "file:///unset");
const isolated = url.hostname === "127.0.0.1" && url.searchParams.get("schema") === "astra_product_test";
const inventory = [
  ["O830", "Tablet Blackview Active 8 Pro", "Tablets"],
  ["N2500", "Masajeador N/A 12 cabezas", "Masajeadores"],
  ["N1522", "Masajeador 4 cabezas", "Masajeadores"],
  ["N2447", "Mini robot inteligente EMO1", "Robots de compañía"],
  ["N2452", "Mini robot inteligente Looi", "Robots de compañía"],
  ["N1452", "Mini robot inteligente Loona", "Robots de compañía"],
  ["N2449", "Mini robot inteligente Ebo Se", "Robots de compañía"],
  ["N2450", "Mini robot inteligente EMO2", "Robots de compañía"],
  ["N2020", "(N2020-S) Foco ventilador", "Focos"],
  ["N755", "Audífonos deportivos", "Audífonos"],
].map(([code, name, category], i) => ({
  code, name, category, id: randomUUID(), slug: randomUUID(), isVisible: true,
  stockUnits: 12, unitPrice: 100 + i, localImageUrl: "/uploads/products/" + code + ".jpg",
}));
const policy = { ...defaults, corrections: false };
async function prepare(channel: AstraChannel, content: string, afterImage = false) {
  const turn: Turn = { id: "shop:" + randomUUID() + ":0", content, senderType: "CUSTOMER",
    direction: "INBOUND", status: "sent", messageType: "TEXT", createdAt: new Date(Date.now() - 8000) };
  const target = { channel, conversationId: "90120", messageId: turn.id };
  const turns: Turn[] = [turn];
  if (afterImage) turns.push(
    { ...turn, direction: "OUTBOUND", senderType: "AGENT", id: "ask", content: modelQuestion,
      astraReply: true, createdAt: new Date(Date.now() - 27000) },
    { ...turn, id: "photo", media: { kind: "image", id: "photo" },
      content: "El cliente compartió una imagen", createdAt: new Date(Date.now() - 29000) },
  );
  let evidence: Evidence | undefined;
  const result = await whatsappDraft(target, {
    ...draftServices, enabled: async () => true, readThread: async () => turns,
    compose: async () => assert.fail("La ficha se obtiene directamente del catálogo"),
  }, policy, ev => { evidence = ev; });
  assert.equal(result.status, 200);
  assert.ok(evidence);
  return { target, turn, turns, ev: evidence, text: result.text };
}

test("La ficha reconocida llega completa en los tres canales sin pedir el código otra vez", { skip: !isolated }, async t => {
  await prisma.product.createMany({ data: inventory });
  t.after(async () => {
    await prisma.product.deleteMany({ where: { id: { in: inventory.map(p => p.id) } } });
    await prisma.$disconnect();
  });
  for (const [input, codes] of [
    ["Y O830", ["O830"]], ["¿Y el precio del O830?", ["O830"]],
    ["Masajeador 12 cabezales", ["N2500"]],
    ["Masajeadorr", ["N2500", "N1522"]],
    ["robotitos de escritorio, precios", inventory.slice(3, 8).map(p => p.code)],
  ] as const) {
    await t.test(input, async () => {
      for (const channel of channels) {
        const { target, turn, ev, text } = await prepare(channel, input);
        const raw = currentBatch(target, [turn], new Date(0), ev, policy.history);
        const parts = suggestionItems(ev, text);
        const expected = [...codes].sort();
        assert.deepEqual(parts.flatMap(p => p.photo ? [catalogPhotoCode(p.photo)] : []).sort(), expected);
        if (channel === "WHATSAPP") assert.equal(raw, undefined);
        else assert.equal(raw, input);
        const body = raw ? await verifiedText(ev, policy, raw) : parts.map(p => p.caption).join("\n");
        assert.ok(body, channel + " " + input);
        for (const code of codes) {
          const item = inventory.find(p => p.code === code)!;
          assert.ok(body.includes(code) && body.includes("S/ " + item.unitPrice + ".00"));
          assert.ok(body.toLowerCase().includes(item.name.split(" ")[0].toLowerCase()));
        }
        if (raw) assert.deepEqual((await deliveryPhotos(ev, policy, raw, body)).map(p => p.code).sort(), expected);
      }
    });
  }
  await t.test("El cliente responde con el código que Astra pidió tras una foto", async () => {
    for (const channel of channels) {
      for (const [input, code] of [["código N755", "N755"], ["N2020-S", "N2020"]]) {
        const { target, turns, ev, text } = await prepare(channel, input, true);
        const batch = (thread: Turn[]) => currentBatch(target, thread, new Date(0), ev, policy.history);
        assert.deepEqual(suggestionItems(ev, text).map(p => p.code), [code]);
        if (channel === "WHATSAPP") {
          assert.equal(batch(turns), undefined);
          continue;
        }
        assert.equal(batch(turns), input, channel + " " + input);
        const reply = await verifiedText(ev, policy, input);
        assert.ok(reply?.includes(code) && reply.includes("S/ "));
        assert.deepEqual((await deliveryPhotos(ev, policy, input, reply!)).map(p => p.code), [code]);
        const [last, prompt, image] = turns;
        assert.equal(batch([last, image]), undefined);
        assert.equal(batch([last, { ...prompt, astraReply: false }, image]), undefined);
        assert.equal(batch([last, prompt, { ...image, content: "Comprobante de pago" }]), undefined);
        assert.equal(batch([last, prompt, image, { ...image, id: "other" }]), undefined);
      }
    }
  });
  await t.test("Despacha una sola ficha aun al reintentar y deja WhatsApp en aprobación manual", async t => {
    const enabledFrom = new Date(Date.now() - 60000);
    const cid = randomUUID();
    const ids: string[] = [];
    t.after(async () => {
      await prisma.astraDispatch.deleteMany({ where: { messageId: { in: ids } } });
      await prisma.chatContact.deleteMany({ where: { id: cid } });
      await prisma.astraDeliveryChannel.deleteMany({ where: { enabledFrom } });
    });
    await prisma.astraDeliveryChannel.createMany({
      data: ["WEB", "MESSENGER"].map(channel => ({ channel, enabledFrom })),
    });
    const quote = /Tablet Blackview Active 8 Pro.*O830.*S\/ 100\.00/i;
    for (const channel of channels) {
      const { target, turn, turns, ev } = await prepare(channel, "Y O830");
      ids.push(turn.id);
      if (channel === "WEB") {
        target.conversationId = cid;
        await prisma.chatContact.create({ data: {
          id: cid, channel, name: "QA",
          conversations: { create: { id: cid, channel, status: "REQUIERE_ASESOR", messages: { create: turn } } },
        } });
      }
      const job = { ...target, state: "ready", attempts: 1, receivedAt: turn.createdAt,
        policyRevision: 0, evidence: ev } as unknown as AstraDraft;
      const timestamp = turn.createdAt.toISOString();
      let posts = 0;
      const io: typeof deliveryIO = {
        policy: async () => ({ config: policy, revision: 0, date: null }),
        enabled: async () => true, read: async () => turns, author: async () => "Astra",
        upload: async (code, url) => {
          assert.equal(channel, "MESSENGER");
          assert.equal(code, "O830");
          assert.equal(catalogPhotoCode(url), code);
          return { path: "qa.jpg", name: "qa.jpg", mimeType: "image/jpeg", size: 3456, url: "https://qa.invalid/qa.jpg" };
        },
        conversation: async id => {
          const inbox = { id: "7", inboxId: "9", channel: "messenger", lastIncomingMessageAt: timestamp, inbox: { name: "QA" } };
          return { inbox, conversation: { id, botEnabled: true, contactInboxes: [inbox], messages: [
            { id: turn.id, contactInboxId: "7", text: turn.content, createdAt: timestamp,
              messageType: "incoming", deletedAt: null, sendError: null },
          ] } };
        },
        post: async (_id, _inbox, body, _key, media) => {
          posts++;
          assert.match(body, quote);
          assert.equal(media?.mimeType, "image/jpeg");
          return { id: "306", contactInboxId: "7", text: body, messageType: "outgoing",
            createdAt: new Date().toISOString(), deletedAt: null, sendError: null };
        },
      };
      await dispatchVerified(job, io);
      await dispatchVerified(job, io);
      assert.equal(posts, channel === "MESSENGER" ? 1 : 0);
      if (channel === "WEB") {
        const messages = await prisma.chatMessage.findMany({ where: { conversationId: cid, direction: "OUTBOUND" } });
        assert.equal(messages.length, 2);
        assert.match(messages.find(m => m.messageType === "TEXT")!.content, quote);
        assert.equal(catalogPhotoCode(messages.find(m => m.messageType === "IMAGE")!.mediaUrl!), "O830");
      }
    }
  });
  await t.test("Solo responde con el modelo verificado y vuelve a leer precio y existencias", async () => {
    const { ev } = await prepare("MESSENGER", "Y O830");
    for (const other of ["O830 y O831", "Y O831", "O830-X", "Ya pagué el O830", "garantía O830",
      "O830 con envío y descuento", "quiero un asesor", "no quiero O830"]) {
      assert.equal(await verifiedText(ev, policy, other), undefined, other);
    }
    const where = { code: "O830" };
    await prisma.product.update({ where, data: { unitPrice: 155 } });
    const fresh = await verifiedText(ev, policy, "Y O830");
    assert.match(fresh ?? "", /S\/ 155\.00/);
    assert.deepEqual(await deliveryPhotos(ev, policy, "Solo texto", fresh!), []);
    await prisma.product.update({ where, data: { stockUnits: 0 } });
    assert.equal(await verifiedText(ev, policy, "Y O830"), undefined);
    assert.deepEqual(await deliveryPhotos(ev, policy, "Y O830", fresh!), []);
  });
});
