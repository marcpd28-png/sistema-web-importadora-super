import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { prisma } from "../prisma";
import { automaticReply } from "./replies";

const db = new URL(process.env.DATABASE_URL || "file:///unset");
const isolated = db.hostname === "127.0.0.1" && db.searchParams.get("schema") === "correction_test";

test("los segmentos se conservan y las reglas solo funcionan al activarlas", { skip: !isolated }, async () => {
  const id = randomUUID();
  const chat = { channel: "messenger" as const, conversationId: id };
  const input = { ...chat, message: id };
  const group = await prisma.botSegment.create({
    data: { id, name: id, automatic: true, channels: [chat.channel], keywords: ["grupo " + id] },
  });
  try {
    const draft = await prisma.botReplyRule.create({
      data: {
        id,
        name: id,
        segmentId: group.id,
        channel: chat.channel,
        mode: "contains",
        keywords: [id],
        text: id,
        updatedBy: id,
      },
    });
    assert.equal(draft.enabled, false);
    assert.equal(await automaticReply(input), null);
    await prisma.botReplyRule.update({ where: { id }, data: { enabled: true } });
    assert.equal(await automaticReply(input), null);
    const query = { ...chat, message: "GRUPO " + id };
    assert.equal((await automaticReply(query))?.text, id);
    assert.equal((await automaticReply(query))?.text, id);
    assert.equal(await prisma.botSegmentMember.count({ where: { segmentId: id } }), 1);
    assert.equal((await automaticReply(input))?.text, id);
    assert.equal(await automaticReply({ ...input, channel: "tiktok" }), null);
    assert.equal(await automaticReply({ ...input, conversationId: randomUUID() }), null);
    await prisma.botReplyRule.update({ where: { id }, data: { enabled: false } });
    assert.equal(await automaticReply(input), null);
  } finally {
    await prisma.botReplyRule.deleteMany({ where: { id } });
    await prisma.botSegment.delete({ where: { id } });
    await prisma.$disconnect();
  }
});
