import { registerTestContact } from "../web-contact.fixture";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { prisma } from "../prisma";
import { syncWebTurn, webIdentity } from "../web-inbox";
import { decodeYCloudEvent, saveYCloudEvent } from "../ycloud-events";
import { segmentChannels, segmentLabel, supportsRule } from "./logic";
import { syncSocialSegments } from "./social-segments";

test("las respuestas solo se vinculan a segmentos que cubren sus canales", () => {
  assert.equal(segmentLabel(segmentChannels), "Todos los canales");
  assert.equal(segmentLabel(["web", "whatsapp"]), "Chat Web · WhatsApp");
  assert.ok(supportsRule(["web", "tiktok"], "tiktok"));
  assert.ok(!supportsRule(["web", "tiktok"], "messenger"));
  assert.ok(!supportsRule(["whatsapp", "messenger"], "all"));
  assert.ok(supportsRule(["messenger", "tiktok"], "all"));
});

const db = new URL(process.env.DATABASE_URL || "file:///unset");
const isolated = db.hostname === "127.0.0.1" && db.searchParams.get("schema") === "segment_test";

test("cuatro bandejas, varias etiquetas, exclusiones, reintentos y retiro manual", { skip: !isolated }, async t => {
  const id = randomUUID();
  const sessionId = randomUUID();
  const web = webIdentity(sessionId, id);
  const business = "+15550001000", customer = "PE." + id;
  const phrase = "Por mayor " + id;
  const previous = await prisma.botSegmentCursor.findMany();
  const token = process.env.SOCIAL_INBOX_API_TOKEN;
  process.env.SOCIAL_INBOX_API_TOKEN = "local-test";
  t.after(async () => {
    if (token === undefined) delete process.env.SOCIAL_INBOX_API_TOKEN;
    else process.env.SOCIAL_INBOX_API_TOKEN = token;
    await prisma.botSegment.deleteMany({ where: { name: { startsWith: id } } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId } });
    await prisma.chatContact.deleteMany({ where: { externalId: { in: [web.externalId, customer] } } });
    await prisma.botSegmentCursor.deleteMany({ where: { channel: { in: ["tiktok", "messenger"] } } });
    await prisma.botSegmentCursor.createMany({ data: previous, skipDuplicates: true });
    await prisma.$disconnect();
  });
  const group = (name: string, channels: string[], automatic = true) =>
    prisma.botSegment.create({ data: { name: id + name, keywords: [phrase], channels, automatic } });
  const all = await group("all", [...segmentChannels]);
  const pair = await group("pair", ["web", "messenger"]);
  const single = await group("single", ["whatsapp"]);
  const manual = await group("manual", [...segmentChannels], false);
  const members = async (segmentId: string) => (await prisma.botSegmentMember.findMany({
    where: { segmentId }, orderBy: { channel: "asc" },
  })).map(m => m.channel);
  const message = "¿Tienen " + phrase.toUpperCase() + "?";
  const row = { sessionId, id, createdAt: new Date(), userMessage: message, finalReply: null, replyPayload: null };
  const webTurn = (historical: boolean) => prisma.$transaction(tx =>
    syncWebTurn(tx, { ...row, id: historical ? id + "-archive" : id }, { historical, customerText: message }));
  const whatsapp = (eventId: string) => decodeYCloudEvent({
    type: "whatsapp.inbound_message.received",
    whatsappInboundMessage: { id: eventId, fromUserId: customer, to: business, type: "text", text: { body: message } },
  }, business)!;
  await registerTestContact(sessionId);
  await webTurn(true);
  await saveYCloudEvent(whatsapp(id + "-archive"), true);
  await saveYCloudEvent({ ...whatsapp(id + "-receipt"), inbound: false });
  assert.deepEqual(await members(all.id), []);
  await Promise.all([webTurn(false), webTurn(false)]);
  const event = whatsapp(id);
  await Promise.all([saveYCloudEvent(event), saveYCloudEvent(event)]);
  assert.deepEqual(await members(all.id), ["web", "whatsapp"]);

  // A conversation shared by different inboxes must not leak labels across
  // channels. Only the second history page has a qualifying customer turn.
  const conversationId = "9007199254740993999";
  let at = new Date().toISOString(), fail = true, includeIncoming = false;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.method, "GET");
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/conversations")) {
      const channel = searchParams.get("channel");
      return Response.json({ data: [{ id: conversationId, botEnabled: false, lastActivityAt: at,
        contactInboxes: [{ channel, id: channel, lastIncomingMessageAt: at }] }], nextCursor: null });
    }
    assert.ok(pathname.endsWith("/messages"));
    if (fail) return new Response("", { status: 503 });
    const turn = { text: message, createdAt: at, messageType: "incoming" };
    if (!searchParams.has("cursor")) return Response.json({
      data: ["messenger", "tiktok"].flatMap(contactInboxId => [
        { ...turn, contactInboxId, messageType: "outgoing" }, { ...turn, contactInboxId, deletedAt: at },
        { ...turn, contactInboxId, systemEvent: "provider_handover" },
      ]), nextCursor: "older",
    });
    return Response.json({ data: [
      { ...turn, contactInboxId: "other" },
      ...(includeIncoming ? ["messenger", "tiktok"].map(contactInboxId => ({ ...turn, contactInboxId })) : []),
    ], nextCursor: null });
  });
  await assert.rejects(syncSocialSegments("messenger"));
  assert.deepEqual(await prisma.botSegmentCursor.findMany(), previous);
  fail = false;
  const sync = () => Promise.all([syncSocialSegments("messenger"), syncSocialSegments("tiktok")]);
  await sync();
  assert.deepEqual(await members(all.id), ["web", "whatsapp"]);
  includeIncoming = true;
  await sync();
  await sync();
  assert.deepEqual(await members(all.id), [...segmentChannels].sort());
  assert.deepEqual(await members(pair.id), ["messenger", "web"]);
  assert.deepEqual(await members(single.id), ["whatsapp"]);
  assert.deepEqual(await members(manual.id), []);
  const key = { segmentId: all.id, channel: "messenger", conversationId };
  await prisma.botSegmentMember.deleteMany({ where: key });
  await prisma.botSegmentRemoval.create({ data: { ...key, removedAt: new Date() } });
  await sync();
  assert.deepEqual(await members(all.id), ["tiktok", "web", "whatsapp"]);
  at = new Date().toISOString();
  await sync();
  assert.deepEqual(await members(all.id), [...segmentChannels].sort());
  assert.equal(await prisma.chatMessage.count({
    where: { conversationId: web.conversationId, direction: "OUTBOUND" },
  }), 0);
});
