import { createHash } from "node:crypto";

// Unique synthetic mobile per disposable test session, stable across retries.
export function testWebContact(session: string) {
  const number = createHash("sha256").update(session).digest().readUInt32BE() % 100_000_000;
  return { name: "Demo", phone: "+519" + String(number).padStart(8, "0") };
}

export async function registerTestContact(sessionId: string) {
  // Seed an already registered chat with no turns for tests that exercise a
  // specific message stream. Registration itself is covered via the HTTP route.
  const { prisma } = await import("./prisma");
  const { syncWebTurn, webContactLogId, webIdentity } = await import("./web-inbox");
  const id = webIdentity(sessionId, "").conversationId;
  await prisma.$transaction(async tx => {
    const row = await tx.shopAssistantLog.upsert({ where: { id: webContactLogId(id) }, update: {}, create: {
      id: webContactLogId(id), sessionId, userMessage: "", intent: "web-contact",
    } });
    if (await tx.conversation.findUnique({ where: { id }, select: { id: true } })) return;
    await syncWebTurn(tx, row, { contact: testWebContact(sessionId) });
    const channel = await tx.astraDeliveryChannel.findUnique({ where: { channel: "WEB" } });
    await tx.conversation.update({ where: { id }, data: { status: "REQUIERE_ASESOR", botEnabled: !!channel?.enabledFrom } });
  });
}
