import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { prisma as db } from "./prisma";
import { getConversations, getConversationsSchema } from "./messages-service";
import { listAdvisorQueue, syncQueueConversations } from "./social-advisor-queue";
import { saveSocialAuthor } from "./social-message-authors";
import { testWebContact } from "./web-contact.fixture";

const url = new URL(process.env.DATABASE_URL || "https://invalid");
const local = url.hostname === "127.0.0.1" && url.searchParams.get("schema") === "desk_control_test";

test("Sin atención humana respeta el historial y la visibilidad en los cuatro canales", { skip: !local }, async t => {
  const owner = randomUUID(), other = randomUUID(), key = randomUUID(), id = String(Date.now());
  const workspaceId = process.env.SOCIAL_INBOX_WORKSPACE_ID || "";
  t.after(async () => {
    await db.socialMessageAuthor.deleteMany({ where: { workspaceId, conversationId: id } });
    await db.socialAdvisorQueue.deleteMany({ where: { conversationId: id } });
    await db.chatContact.deleteMany({ where: { name: key } });
    await db.user.deleteMany({ where: { id: owner } });
    await db.$disconnect();
  });
  await db.user.create({ data: { id: owner, email: owner+"@example.invalid", name: "Demo", role: "ASESOR", passwordHash: "disabled" } });
  for (const channel of ["WEB", "WHATSAPP"] as const) {
    const chat = await db.conversation.create({ data: {
      channel, assignedUser: { connect: { id: owner } }, webInboxPhone: channel === "WEB" ? testWebContact(key).phone : null,
      contact: { create: { channel, name: key, externalId: randomUUID() } },
    } });
    const input = getConversationsSchema.parse({ channel, withoutHuman: "true", search: key, openConversationId: chat.id });
    const list = (advisorId?: string) => getConversations(input, { advisorId, mobile: true });
    const message = (senderType: "BOT" | "CUSTOMER" | "AGENT", status = "sent") =>
      db.chatMessage.create({ data: { conversationId: chat.id, senderType, status, content: "Demo",
        direction: senderType === "CUSTOMER" ? "INBOUND" : "OUTBOUND" } });
    await message("CUSTOMER");
    await message("BOT");
    await message("AGENT", "failed");
    assert.equal((await list()).total, 1);
    assert.equal((await list(owner)).items[0]?.id, chat.id);
    assert.equal((await list(other)).items.length, 0);
    assert.equal((await list(other)).openConversation, undefined);
    if (channel === "WEB") {
      const call = await db.webCallAttempt.create({ data: { id: randomUUID(), conversationId: chat.id, video: false,
        startedAt: new Date(), missedAfter: new Date() } });
      assert.equal((await list()).total, 1);
      await db.webCallAttempt.update({ where: { id: call.id }, data: { answeredAt: new Date() } });
      assert.equal((await list()).total, 0);
      await db.webCallAttempt.delete({ where: { id: call.id } });
    }
    await message("AGENT", "delivered");
    await message("CUSTOMER");
    await message("BOT");
    const result = await list(owner);
    assert.equal(result.total, 0);
    assert.equal(result.openConversation?.id, chat.id);
  }
  for (const channel of ["messenger", "tiktok"] as const) {
    const where = { channel_conversationId: { channel, conversationId: id } };
    await db.socialAdvisorQueue.create({ data: { ...where.channel_conversationId, name: key, botEnabled: true,
      createdAt: new Date(), lastActivityAt: new Date(), needsReply: false } });
    const list = (viewer?: string) => listAdvisorQueue(channel === "tiktok" ? { shared: channel, viewer }
      : viewer ?? { admin: true, advisorId: null }, "withoutHuman", key, null);
    await saveSocialAuthor(channel, id, "1", "Astra");
    await saveSocialAuthor(channel, id, "2", "Super Bot");
    assert.equal((await list(other)).data[0]?.id, id);
    await db.socialAdvisorQueue.update({ where, data: { advisorId: owner, needsReply: true } });
    assert.equal((await list(other)).data.length, 0);
    assert.equal((await list(owner)).data.length, 1);
    if (channel === "messenger") {
      await saveSocialAuthor(channel, id, "3", "Demo");
    } else {
      await db.socialAdvisorQueueState.upsert({ where: { channel }, create: { channel, startedAt: new Date(0) }, update: {} });
      const createdAt = new Date().toISOString();
      const sync = (sendError: string | null, senderId: string | null) => syncQueueConversations([{ id, createdAt, lastActivityAt: createdAt,
        botEnabled: true, contact: { fullName: key },
        contactInboxes: [{ id: "1", inboxId: "2", channel, lastIncomingMessageAt: createdAt, inbox: { name: "Test" } }],
        messages: [{ id: "3", createdAt, contactInboxId: "1", text: "Demo", senderType: "user", senderId,
          messageType: "outgoing", sendError, deletedAt: null }],
      }], channel);
      await sync("failed", "45");
      await sync(null, null); // Echo of an automated send, not an identified user.
      assert.equal((await list()).data.length, 1);
      await sync(null, "45");
      assert.equal(await db.socialMessageAuthor.count({ where: { workspaceId, channel, conversationId: id, authorName: "Equipo" } }), 1);
    }
    assert.equal((await list()).data.length, 0);
    assert.equal((await list(owner)).data.length, 0);
  }
});
