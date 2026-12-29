import type { FacebookAstraControl, Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { commentsBridge, type FacebookCommentsStatus } from "./facebook-comments";
import { SocialInboxError } from "./social-inbox";

const id = 1;
export const readControl = () => prisma.facebookAstraControl.findUnique({ where: { id } });
export const running = (row: FacebookAstraControl | null) =>
  !!row?.heartbeat && Date.now() - row.heartbeat.getTime() < 90_000;
export function controlView(row: FacebookAstraControl | null) {
  return { revision: row?.revision ?? 0, enabled: !!row?.enabledAt,
    running: running(row), error: !!row?.lastError };
}

export async function setAutomation(enabled: boolean, revision: number, actorId: string) {
  const row = await readControl();
  if (!row || row.revision !== revision || Boolean(row.enabledAt) === enabled)
    throw new SocialInboxError("El estado cambió. Actualiza la bandeja.", 409);
  let pageId: string | null = null;
  if (enabled) {
    const status = await commentsBridge<FacebookCommentsStatus>("/status");
    if (!status.ready || !/^\d+$/.test(status.pageId) || !running(row))
      throw new SocialInboxError("Comprueba la conexión y el proceso de Astra antes de activar.", 409);
    pageId = status.pageId;
  }
  const updated = await prisma.facebookAstraControl.updateMany({
    where: { id, revision },
    data: { revision: { increment: 1 }, enabledAt: enabled ? new Date() : null, actorId, pageId, lastError: false },
  });
  if (!updated.count) throw new SocialInboxError("El estado cambió. Actualiza la bandeja.", 409);
  return controlView(await readControl());
}

// Serialize the last eligibility check and enqueue with OFF and manual takeover.
// A request already accepted by ChatbotX cannot be recalled.
export async function withControl<T>(fn: (row: FacebookAstraControl | null, tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "FacebookAstraControl" WHERE id = 1 FOR UPDATE`;
    return fn(await tx.facebookAstraControl.findUnique({ where: { id } }), tx);
  }, { timeout: 14_000, maxWait: 3000 });
}

export async function manualTakeover(threadId: string, messageId?: string) {
  return withControl(async (row, tx) => {
    if (!row) return;
    const sent = messageId && await tx.facebookAstraDecision.findUnique({ where: { key: "message:" + threadId + ":" + messageId } });
    if (sent && ["queued", "sending", "uncertain"].includes(sent.outcome))
      throw new SocialInboxError("Astra ya tramitó este comentario. Revisa el hilo antes de responder.", 409);
    if (row.enabledAt) {
      const key = "manual:" + threadId;
      await tx.facebookAstraDecision.upsert({ where: { key }, create: { key, threadId, revision: row.revision, outcome: "manual" },
        update: { revision: row.revision, createdAt: new Date() } });
    }
  });
}

// Re-enabling a thread never makes comments from the paused interval eligible.
export async function resumeThread(threadId: string) {
  const key = "manual:" + threadId;
  await withControl(async (row, tx) => {
    if (!row) return;
    await tx.facebookAstraDecision.upsert({
      where: { key }, create: { key, threadId, revision: row.revision, outcome: "resumed" },
      update: { revision: row.revision, createdAt: new Date(), outcome: "resumed" },
    });
  });
}
