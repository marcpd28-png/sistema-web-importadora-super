import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { prisma } from "./prisma";
import { getConversations, getConversationsSchema, updateConversation, UNASSIGNED_ADVISOR_FILTER } from "./messages-service";
import { formatReplyWait, isReplyOverdue, localReplyWait } from "./inbox-wait";
import { inboxMessages } from "./web-inbox";

const db = new URL(process.env.DATABASE_URL || "http://invalid");
const local = ["localhost", "127.0.0.1"].includes(db.hostname) && db.searchParams.get("schema") === "ycloud_test";

for (const channel of ["WEB", "WHATSAPP"] as const) {
  test(`${channel}: lectura, historial, envíos y filtro por asesora`, { skip: !local }, async t => {
    const prefix = randomUUID();
    const owner = await prisma.user.create({ data: {
      email: prefix + "@example.invalid", name: "Test", role: "ASESOR", passwordHash: "unused",
    } });
    t.after(async () => {
      await prisma.chatContact.deleteMany({ where: { name: { startsWith: prefix } } });
      await prisma.user.delete({ where: { id: owner.id } });
      await prisma.$disconnect();
    });
    const start = Date.parse("2026-12-16T12:00:00Z");
    const at = (minutes: number) => new Date(start + minutes * 60_000);
    const create = async (index: number, assignedUserId: string | null) => prisma.conversation.create({ data: {
      id: "web_" + prefix + index, channel, unreadCount: 2,
      webInboxPhone: channel === "WEB" ? "5190000000" + index : null,
      assignedUser: assignedUserId ? { connect: { id: assignedUserId } } : undefined,
      status: index === 1 ? "REQUIERE_ASESOR" : "ATENDIENDO",
      lastMessageAt: at(index), contact: { create: { channel, name: prefix + index, externalId: prefix + index } },
    } });
    const id = (await create(1, null)).id;
    const other = (await create(2, owner.id)).id;
    const question = (minute: number, conversationId = id) => ({
      conversationId, content: "Pregunta", senderType: "CUSTOMER" as const, direction: "INBOUND" as const, createdAt: at(minute),
    });
    const reply = { conversationId: id, content: "Respuesta", senderType: "AGENT" as const, direction: "OUTBOUND" as const };
    const list = (params = {}, advisorId?: string) => getConversations(
      getConversationsSchema.parse({ search: prefix, channel, unanswered: true, limit: 1, ...params }), { advisorId });
    const since = async () => (await prisma.conversation.findUniqueOrThrow({ where: { id } })).replyPendingSince?.getTime();
    await prisma.chatMessage.createMany({ data: [
      question(100), question(0), question(40, other),
      { ...question(-5), status: "deleted" },
      { ...reply, senderType: "SYSTEM", createdAt: at(120), status: "sent" },
    ] });
    await updateConversation(id, { markAsRead: true });
    const first = await list();
    assert.equal(first.items[0].id, id);
    assert.equal(first.items[0].unreadCount, 2);
    assert.equal(first.hasMore, true);
    assert.equal(first.total, 2);
    assert.equal(first.replyCounts?.byAdvisor?.[UNASSIGNED_ADVISOR_FILTER], 1);
    assert.equal(first.replyCounts?.byAdvisor?.[owner.id], 1);
    assert.equal((await list({ page: 2 })).items[0].id, other);
    assert.equal((await list({ assignedUserId: owner.id })).total, 1);
    const scoped = await list({ openConversationId: other }, "another-advisor");
    assert.equal(scoped.replyCounts?.byAdvisor, undefined);
    assert.equal(scoped.replyCounts?.total, 1);
    assert.equal(scoped.openConversation, undefined);
    const wait = localReplyWait(first.items[0].replyPendingSince);
    assert.equal(wait.pendingSince, start);
    assert.equal(formatReplyWait(start, at(1501).getTime()), "1 d 1 h 1 min");
    assert.equal(isReplyOverdue(wait, at(1440).getTime()), false);
    assert.equal(isReplyOverdue(wait, at(1440).getTime() + 1), true);
    if (channel === "WHATSAPP") assert.deepEqual(first.items[0].whatsappLastInboundAt, at(100));

    const outgoing = await prisma.chatMessage.create({ data: { ...reply, createdAt: at(130), status: "pending" } });
    for (const status of ["sending", "uncertain", "accepted", "failed", "cancelled"]) {
      await prisma.chatMessage.update({ where: { id: outgoing.id }, data: { status } });
      assert.equal(await since(), start);
    }
    await prisma.chatMessage.update({ where: { id: outgoing.id }, data: { status: "sent" } });
    const after = await list({ openConversationId: id });
    assert.equal(after.openConversation?.id, id);
    assert.equal(after.openConversation?.replyPendingSince, null);
    assert.equal(after.total, 1);
    await prisma.chatMessage.update({ where: { id: outgoing.id }, data: { status: "failed" } });
    assert.equal(await since(), start);
    await prisma.chatMessage.update({ where: { id: outgoing.id }, data: { status: "delivered" } });
    await prisma.chatMessage.createMany({ data: [question(155), question(130), question(50)] });
    assert.equal(await since(), at(130).getTime());
    await prisma.chatMessage.create({ data: { ...reply, createdAt: at(145), status: "read" } });
    assert.equal(await since(), at(155).getTime());
    await prisma.chatMessage.create({ data: { ...reply, senderType: "BOT", createdAt: at(160), status: "sent" } });
    assert.equal(await since(), undefined);
    if (channel === "WEB") {
      await prisma.chatMessage.createMany({ data: inboxMessages({
        id: prefix, createdAt: at(170), sessionId: null, userMessage: "Hola", finalReply: "Hola", replyPayload: null,
      }, id) });
      assert.equal(await since(), undefined);
      await prisma.chatMessage.delete({ where: { id: "shop:" + prefix + ":1" } });
      assert.equal(await since(), at(170).getTime());
    }
  });
}
