import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { prisma } from "./prisma";
import { saveSocialAuthor, withSocialAuthors } from "./social-message-authors";
import type { SocialMessage } from "./social-inbox";

const database = new URL(process.env.DATABASE_URL || "http://invalid");
const local = ["127.0.0.1", "localhost"].includes(database.hostname)
  && database.searchParams.get("schema") === "inbox_authors_test";

test("el historial conserva cada autor por mensaje, canal, conversación y espacio", { skip: !local }, async () => {
  const previous = process.env.SOCIAL_INBOX_WORKSPACE_ID;
  const workspaceId = randomUUID();
  const chat = "111";
  const message: SocialMessage = { id: "201", messageType: "outgoing", senderType: "api", contactInboxId: "42",
    text: null, attachments: [{ id: "7", name: "foto.jpg", url: null }], deletedAt: null, sendError: null, createdAt: new Date().toISOString() };
  try {
    process.env.SOCIAL_INBOX_WORKSPACE_ID = workspaceId;
    await saveSocialAuthor("messenger", chat, message.id, "Candy");
    assert.equal(await saveSocialAuthor("messenger", chat, message.id, "Geydy"), "Candy");
    await saveSocialAuthor("messenger", chat, "202", "Geydy");
    await saveSocialAuthor("messenger", chat, "203", "Super Bot");
    const rows = await withSocialAuthors("messenger", chat, [message, { ...message, id: "202" },
      { ...message, id: "203" }, { ...message, id: "204" }, { ...message, messageType: "incoming" }]);
    assert.deepEqual(rows.map(row => row.authorName), ["Candy", "Geydy", "Super Bot", undefined, undefined]);
    assert.equal((await withSocialAuthors("messenger", "112", [message]))[0].authorName, undefined);
    assert.equal((await withSocialAuthors("tiktok", chat, [message]))[0].authorName, undefined);
    process.env.SOCIAL_INBOX_WORKSPACE_ID = randomUUID();
    assert.equal((await withSocialAuthors("messenger", chat, [message]))[0].authorName, undefined);
  } finally {
    if (previous === undefined) delete process.env.SOCIAL_INBOX_WORKSPACE_ID;
    else process.env.SOCIAL_INBOX_WORKSPACE_ID = previous;
    await prisma.socialMessageAuthor.deleteMany({ where: { workspaceId } });
    await prisma.$disconnect();
  }
});
