import { meteredTurn, startMeter } from "../src/lib/astra-usage-worker";
import { semanticEnabled, syncVectors } from "../src/lib/astra-semantic";
import { identities } from "../src/lib/astra-catalog-retrieval";
import { messengerMessagesSince, redirectMessenger } from "../src/lib/messenger-continuation";
import { qualityLoop } from "../src/lib/astra-quality-worker";
import { turnTrace } from "../src/lib/astra-turn-trace";
import { dispatchLoop } from "../src/lib/astra-dispatch";
import { followupLoop } from "../src/lib/astra-resume-quote";
import { directSales, notifySales } from "../src/lib/astra-direct-sales";
import { prisma } from "../src/lib/prisma";
import {flagPickup,pickupDestination} from "../src/lib/astra-pickup-shipping";
import { claimDraft, draftLifetime, queueDrafts, runDraft, type DraftTarget } from "../src/lib/astra-review";
import { socialRequest, type SocialPage } from "../src/lib/social-inbox";
import type { QueueSource } from "../src/lib/social-advisor-queue";
import { draftServices } from "../src/lib/whatsapp-draft";
import { setTimeout as sleep } from "node:timers/promises";
import { syncSocialSegments } from "../src/lib/bot-studio/social-segments";

const shutdown = new AbortController();
const { signal } = shutdown;
process.once("SIGTERM", () => shutdown.abort());
process.once("SIGINT", () => shutdown.abort());

async function pause(ms: number) {
  await sleep(ms, undefined, { signal }).catch(error => {
    if (!signal.aborted) throw error;
  });
}

async function localQueue(since: Date) {
  const rows = await prisma.$queryRaw<Array<DraftTarget & { receivedAt: Date }>>`
    SELECT c.channel::text AS channel, c.id AS "conversationId", m.id AS "messageId", m."createdAt" AS "receivedAt"
    FROM "Conversation" c CROSS JOIN LATERAL (
      SELECT id, "senderType", "direction", "createdAt", status FROM "ChatMessage"
      WHERE "conversationId"=c.id ORDER BY "createdAt" DESC,id DESC LIMIT 1
    ) m
    WHERE c.channel IN ('WHATSAPP','WEB') AND c."lastMessageAt">=${since}
      AND m.direction='INBOUND' AND m."senderType"='CUSTOMER' AND m.status IS DISTINCT FROM 'deleted'
      AND NOT EXISTS (SELECT 1 FROM "ChatContact" cc WHERE cc.id=c."contactId" AND cc."externalId" LIKE 'SIMULATOR:%')`;
  await queueDrafts(rows);
}

let messengerStart: Date;
async function messengerQueue(since: Date) {
  since = new Date(Math.max(+since, +messengerStart));
  let cursor: string | null = null;
  for (let i = 0; i < 200 && !signal.aborted; i++) {
    const params = new URLSearchParams({ channel: "messenger", botCategory: "all", perPage: "50" });
    if (cursor) params.set("cursor", cursor);
    const page: SocialPage<QueueSource> = await socialRequest("/conversations?" + params);
    for(const c of page.data){
      const incoming=c.messages?.find(m=>m.messageType==="incoming"&&!m.deletedAt&&m.text&&Date.parse(m.createdAt)>=+since&&
        c.contactInboxes.some(i=>i.channel==="messenger"&&i.id===m.contactInboxId)&&pickupDestination(m.text));
      if(incoming?.text)await prisma.$transaction(tx=>flagPickup(tx,{channel:"MESSENGER",conversationId:c.id},incoming.text!,new Date(incoming.createdAt)));
    }
    for (const c of page.data) {
      const inbox=c.contactInboxes.find(i=>i.channel==="messenger");
      // The Messenger list sometimes omits the inbox timestamp, even when the
      // history already contains the inbound message. Activity is a scan hint.
      const activity = Math.max(Date.parse(c.lastActivityAt || c.createdAt) || 0,
        Date.parse(inbox?.lastIncomingMessageAt || "") || 0,
        ...(c.messages || []).map(m=>Date.parse(m.createdAt) || 0));
      if (!inbox || activity < +since || c.archivedAt || !c.botEnabled || c.assignedUserId) continue;
      const history=await messengerMessagesSince(c.id,+since);
      const targets=history.filter(m=>m.contactInboxId===inbox.id && m.messageType==="incoming" &&
        !m.deletedAt && !m.systemEvent && !m.sendError && Date.parse(m.createdAt)>=+since);
      await queueDrafts(targets.reverse().map(m=>({channel:"MESSENGER",conversationId:c.id,
        messageId:m.id,receivedAt:new Date(m.createdAt)})));
    }
    const oldest = page.data.at(-1);
    if (!page.nextCursor || !oldest || Date.parse(oldest.lastActivityAt || oldest.createdAt) < since.getTime()) return;
    if (cursor === page.nextCursor) break;
    cursor = page.nextCursor;
  }
  throw new Error("Partial scan");
}

// An overlap covers new arrivals while paging. A failed scan preserves its cursor.
async function discover(channel: "store" | "messenger") {
  const cursor = await prisma.astraDraftCursor.findUniqueOrThrow({ where: { channel } });
  const start = new Date();
  const since = new Date(Math.max(start.getTime() - draftLifetime, cursor.since.getTime() - 90_000));
  if (channel === "store") await localQueue(since);
  else await messengerQueue(since);
  await prisma.astraDraftCursor.updateMany({
    where: { channel, since: { lt: start } }, data: { since: start },
  });
}

async function work() {
  if (!await draftServices.enabled()) return;
  for (let i = 0; i < 8 && !signal.aborted; i++) {
    const job = await claimDraft();
    if (!job) return;
    await meteredTurn(job, async () => {
      const started=Date.now();
      try {
        if (job.channel==="MESSENGER" && job.state==="running") {
          await redirectMessenger(job,messengerStart);
          await prisma.astraDraft.updateMany({where:{channel:job.channel,conversationId:job.conversationId,
            messageId:job.messageId,state:"running",attempts:job.attempts},data:{state:"checkout"}});
          return;
        }
        if (await directSales(job)) {
          await prisma.astraDraft.updateMany({where:{channel:job.channel,conversationId:job.conversationId,
            messageId:job.messageId,state:"running",attempts:job.attempts},data:{state:"checkout"}});
          return;
        }
      } catch {
        // Never fall through to product recognition for a checkout or payment image.
        turnTrace(job,"sale",started,job.attempts<2?"retry":"checkout-review","error");
        await prisma.astraDraft.updateMany({where:{channel:job.channel,conversationId:job.conversationId,
          messageId:job.messageId,state:"running",attempts:job.attempts},data:job.attempts<2 ?
            {state:"pending",dueAt:new Date(Date.now()+4500)}:{state:"review"}});
        return;
      }
      await runDraft(job);
    });
  }
}

async function loop(label: string, task: () => Promise<unknown>, interval: number) {
  while (!signal.aborted) {
    try { await task(); }
    catch (error) {
      console.error("[drafts]", label, error instanceof Error ? error.name : "error");
      await pause(5000);
    }
    if (!signal.aborted) await pause(interval);
  }
}

async function main() {
  startMeter();
  messengerStart=(await prisma.astraDraftCursor.upsert({where:{channel:"messenger-links-start"},update:{},
    create:{channel:"messenger-links-start",since:new Date()}})).since;
  console.log("[drafts] Inicio de Astra y entregas verificadas por canal");
  await Promise.all([
    loop("semantic-index", async () => {
      if (semanticEnabled()) await syncVectors(await identities());
    }, 600_000),
    loop("store", () => discover("store"), 2500),
    loop("messenger", () => discover("messenger"), 6000),
    loop("instagram-stock", async () => (await import("../src/lib/instagram-stock")).instagramStockLoop(), 8000),
    loop("segments-messenger", () => syncSocialSegments("messenger"), 15000),
    loop("segments-tiktok", () => syncSocialSegments("tiktok"), 15000),
    loop("quality", qualityLoop, 12000),
    loop("sales", () => notifySales(), 5000),
    loop("receipt-method", async()=> (await import("../src/lib/astra-receipt-ocr")).inspectReceipt(), 3000),
    loop("unassigned-web", async()=> (await import("../src/lib/web-unassigned-receipts"))
      .findUnassignedWebReceipts(new Date(Date.now()-45*60000)), 1800000),
    loop("quote-followup", followupLoop, 120000),
    loop("verified", dispatchLoop, 2000),
    loop("expiry", () => prisma.astraDraft.deleteMany({
      where: { receivedAt: { lte: new Date(Date.now() - draftLifetime) } },
    }), 300_000),
    loop("generation", work, 1300), loop("generation", work, 1600),
  ]);
  await prisma.$disconnect();
}

void main();
