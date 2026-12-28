import { prisma } from "../src/lib/prisma";
import { syncWebTurn, webIdentity } from "../src/lib/web-inbox";

async function sync() {
  const apply = process.argv.includes("--apply");
  const sessions = new Set<string>();
  let rows = 0, messages = 0, inserted = 0, unlinked = 0;
  let cursor: string | undefined;
  for (;;) {
    const batch = await prisma.shopAssistantLog.findMany({
      select: { id: true, sessionId: true, userMessage: true, finalReply: true, replyPayload: true, createdAt: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 100,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (!batch.length) break;
    for (const row of batch) {
      rows++;
      if (!row.sessionId) unlinked++;
      sessions.add(webIdentity(row.sessionId, row.id).conversationId);
      if (row.userMessage || row.finalReply) messages += row.finalReply ? 2 : 1;
      if (apply) inserted += await prisma.$transaction(tx => syncWebTurn(tx, row, { historical: true }));
    }
    cursor = batch[batch.length - 1].id;
  }
  console.log({ apply, rows, conversations: sessions.size, unlinked, messages, inserted });
}

sync().catch(error => {
  console.error("No se pudo sincronizar la bandeja web.", error.name, error.code);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
