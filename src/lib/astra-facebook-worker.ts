import type { FacebookAstraControl } from "@prisma/client";
import { prisma } from "./prisma";
import { buildSellableProductWhere } from "./store-shared";
import { salesGuard } from "./astra-eligibility";
import { isAdultAssistantProduct } from "./shop-assistant";
import { listVisualReferences } from "./product-ad-references";
import { facebookProduct, hold, maxAge, publicAnswer } from "./astra-facebook";
import { commentsBridge, loadFacebookComments, safeFacebookComment, validateCommentId,
  type FacebookCommentThread, type FacebookCommentsStatus, type FacebookCommentMessage, type FacebookCommentPost } from "./facebook-comments";
import { socialConversation, socialRequest } from "./social-inbox";
import { readControl, withControl } from "./astra-facebook-control";

type Thread = Awaited<ReturnType<typeof loadFacebookComments>>;
type Prepared = Thread["thread"] & { inboxId: string; contactInboxId: string; replyToMessageId: string; replyToMessageCreatedAt: string };
type Batch = { data: FacebookCommentThread[]; nextPage: number | null };
async function catalog(post: FacebookCommentPost) {
  const match = facebookProduct(post, await listVisualReferences(true));
  if (!match) return null;
  const row = await prisma.product.findFirst({
    where: { AND: [buildSellableProductWhere(), salesGuard, { code: match.code, id: match.productId, syncEnabled: true }] },
    select: { code: true, name: true, category: true, brand: true, stockUnits: true, unitPrice: true, wholesalePrice: true,
      wholesaleMinQty: true, lastSyncedAt: true, unitLabel: true },
  });
  if (!row?.lastSyncedAt || isAdultAssistantProduct(row)) return null;
  return { ...row, unitPrice: Number(row.unitPrice), wholesalePrice: row.wholesalePrice == null ? null : Number(row.wholesalePrice),
    boxPrice: null, unitsPerBox: null, synced: row.lastSyncedAt.getTime() };
}

function eligible({ thread, data }: Thread) {
  const m = data[0];
  if (thread.botEnabled !== true || thread.archivedAt || !m || m.type !== "comment" || m.messageType !== "incoming" ||
      m.deletedAt || m.attachments?.length || !m.sourceId || !/^\d+(?:_\d+)?$/.test(m.sourceId) ||
      !/^\d+$/.test(m.id) || data.some(x => x.messageType !== "incoming")) return;
  return m;
}

async function decide(thread: Thread, m: FacebookCommentMessage) {
  return publicAnswer(m.text ?? "", async () => {
    const post = await commentsBridge<FacebookCommentPost>("/threads/" + thread.thread.id + "/post");
    if (!post.id || post.id !== thread.thread.postId) return null;
    return catalog(post);
  }, Date.now());
}

// Read-only preview deliberately ignores age. It cannot claim, enqueue or alter bot ownership.
export async function previewFacebook(id: string) {
  const thread = await loadFacebookComments(validateCommentId(id));
  const message = eligible(thread);
  if (!message) return hold("Hilo atendido, pausado o sin comentario público elegible.");
  const result = await decide(thread, message);
  return { ...result, messageId: message.id };
}

function recent(createdAt: string, control: FacebookAstraControl) {
  const time = Date.parse(createdAt), now = Date.now();
  return control.enabledAt && time > +control.enabledAt && time <= now && now - time <= maxAge;
}

async function processThread(id: string, control: FacebookAstraControl) {
  const first = await loadFacebookComments(validateCommentId(id));
  const msg = eligible(first);
  if (!msg || !recent(msg.createdAt, control) || first.thread.id !== id) return;
  const key = "message:" + id + ":" + msg.id;
  const source = control.pageId + ":" + msg.sourceId;
  const seen = await prisma.facebookAstraDecision.findFirst({ where: { OR: [
    { key }, { source }, { threadId: id, outcome: { in: ["manual", "sending", "uncertain", "queued", "review"] } },
  ] } });
  const resumed = await prisma.facebookAstraDecision.findUnique({ where: { key: "manual:" + id } });
  if (seen || (resumed && Date.parse(msg.createdAt) <= +resumed.createdAt)) return;
  const plan = await decide(first, msg);
  const record = { key, source, threadId: id, revision: control.revision };
  if (!plan.reply) {
    await prisma.facebookAstraDecision.createMany({ data: [{ ...record, outcome: "review" }], skipDuplicates: true });
    return;
  }
  // The existing bridge checks can_comment, page ownership, token and competing native automations.
  const binding = await commentsBridge<Prepared>("/threads/" + id + "/prepare?messageId=" + msg.id);
  if (binding.botEnabled !== true || binding.archivedAt || binding.postId !== first.thread.postId || binding.id !== id ||
      !binding.replyToMessageCreatedAt || Date.parse(binding.replyToMessageCreatedAt) !== Date.parse(msg.createdAt) ||
      binding.replyToMessageId !== msg.id || binding.contactInboxId !== msg.contactInboxId) return;
  const latest = await loadFacebookComments(id);
  const current = eligible(latest);
  if (!current || current.id !== msg.id || current.sourceId !== msg.sourceId || current.createdAt !== msg.createdAt ||
      current.text !== msg.text || latest.thread.postId !== binding.postId || current.contactInboxId !== binding.contactInboxId) return;
  if ((await decide(latest, current)).reply !== plan.reply) {
    await prisma.facebookAstraDecision.createMany({ data: [{ ...record, outcome: "review" }], skipDuplicates: true });
    return;
  }
  const { conversation, inbox } = await socialConversation(id, "messenger");
  if (conversation.id !== id || conversation.botEnabled !== true || conversation.archivedAt || conversation.assignedUserId ||
      inbox.id !== binding.contactInboxId || inbox.inboxId !== binding.inboxId) return;
  // Commit a durable reservation before making a network request. A crash or timeout must never trigger a resend.
  const claim = await prisma.facebookAstraDecision.createMany({ data: [{ ...record, outcome: "sending" }], skipDuplicates: true });
  if (!claim.count) return;
  await withControl(async (state, tx) => {
    const allowed = state?.enabledAt && state.pageId === control.pageId && state.revision === control.revision &&
      recent(msg.createdAt, state) && process.env.FACEBOOK_COMMENTS_ENABLED !== "false" &&
      !await tx.facebookAstraDecision.findFirst({ where: { threadId: id, key: { not: key }, OR: [
        { outcome: { notIn: ["cancelled", "resumed"] } },
        { outcome: "resumed", createdAt: { gte: new Date(msg.createdAt) } },
      ] } }) &&
      !await tx.socialAdvisorQueue.findFirst({ where: { channel: "messenger", conversationId: id,
        OR: [{ advisorId: { not: null } }, { botEnabled: false }] } });
    let outcome = "cancelled";
    if (allowed) {
      outcome = "uncertain";
      try {
        const result = await socialRequest<FacebookCommentMessage>("/conversations/" + id + "/messages", {
          text: plan.reply, inboxId: binding.inboxId, replyToMessageId: msg.id,
          replyToMessageCreatedAt: binding.replyToMessageCreatedAt, isPrivateReply: false,
        }, "astra-fb:" + source, AbortSignal.timeout(8000));
        const ack = safeFacebookComment(result, binding.contactInboxId);
        if (ack?.id && !ack.sendError) outcome = "queued";
      } catch { /* Unknown delivery. Keep the reservation and refer to the inbox. */ }
    }
    await tx.facebookAstraDecision.update({ where: { key }, data: { outcome } });
  });
}

export async function facebookCycle() {
  if (process.env.FACEBOOK_COMMENTS_ENABLED === "false") return;
  const control = await prisma.facebookAstraControl.upsert({ where: { id: 1 },
    create: { id: 1, heartbeat: new Date() }, update: { heartbeat: new Date() } });
  if (!control.enabledAt || !control.pageId) return;
  let failed = false;
  try {
    const status = await commentsBridge<FacebookCommentsStatus>("/status");
    if (!status.ready || status.pageId !== control.pageId) throw Error("page");
    for (let page = 1; page <= 4; page++) {
      const batch = await commentsBridge<Batch>("/threads?status=pending&page=" + page);
      const handled = new Set((await prisma.facebookAstraDecision.findMany({
        where: { threadId: { in: batch.data.map(row => row.id) }, outcome: { notIn: ["cancelled", "resumed"] } },
        select: { threadId: true },
      })).map(d => d.threadId));
      for (const row of batch.data) {
        if (handled.has(row.id) || !row.botEnabled || row.archivedAt || !recent(row.lastActivityAt ?? "", control)) continue;
        if ((await readControl())?.revision !== control.revision) return;
        try { await processThread(row.id, control); } catch { failed = true; }
      }
      if (!batch.nextPage || !recent(batch.data.at(-1)?.lastActivityAt ?? "", control)) break;
    }
  } catch { failed = true; }
  failed ||= !!await prisma.facebookAstraDecision.findFirst({
    where: { revision: control.revision, outcome: { in: ["uncertain", "sending"] } },
  });
  await prisma.facebookAstraControl.updateMany({ where: { id: 1, revision: control.revision },
    data: { lastError: failed, heartbeat: new Date() } });
}
