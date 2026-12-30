import { createHash, ECDH } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { sendNotification } from "web-push";
import { z } from "zod";
import { prisma } from "./prisma";
import { getPublicSiteUrl } from "./site-url";
import { webIdentity } from "./web-inbox";
import { ringingCall } from "./web-calls";

// Only allow delivery to the push gateways used by supported browsers.
// A public subscription form must never become an arbitrary HTTP client.
export function pushGateway(endpoint: string) {
  if (!URL.canParse(endpoint)) return false;
  const url = new URL(endpoint);
  const host = url.hostname;
  return url.protocol === "https:" && !url.port && !url.username && !url.password && !url.hash &&
    url.pathname.length > 1 && (host === "fcm.googleapis.com" ||
      host === "push.services.mozilla.com" || host.endsWith(".push.services.mozilla.com") ||
      host === "push.apple.com" || host.endsWith(".push.apple.com") ||
      host.endsWith(".notify.windows.com"));
}

const key = (length: number) => z.string().length(length).regex(/^[\w-]+$/);
const subscriptionSchema = z.object({
  endpoint: z.string().max(2048).refine(pushGateway),
  keys: z.object({
    auth: key(22),
    p256dh: key(87).refine(value => {
      try {
        const bytes = Buffer.from(value, "base64url");
        return bytes[0] === 4 && ECDH.convertKey(bytes, "prime256v1").length === 65;
      } catch { return false; }
    }),
  }),
});
export const preferenceSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("enable"), binding: z.string().uuid(), subscription: subscriptionSchema,
    // Pre-upgrade clients only requested calls.
    calls: z.boolean().default(true), messages: z.boolean().default(false),
    days: z.union([z.literal(1), z.literal(30)]).default(1),
  }),
  z.object({ action: z.literal("disable"), binding: z.string().uuid() }),
  z.object({ action: z.literal("test"), binding: z.string().uuid(), testId: z.string().uuid(),
    endpoint: z.string().max(2048).refine(pushGateway) }),
]);

async function keys() {
  const file = process.env.WEB_PUSH_FILE || path.join(homedir(), ".importadora", "web-push.json");
  return z.object({ publicKey: key(87), privateKey: key(43) }).parse(JSON.parse(await readFile(file, "utf8")));
}
export async function pushPublicKey() { return (await keys()).publicKey; }

type Preference = z.infer<typeof preferenceSchema>;
export async function saveCallPreference(session: string, input: Exclude<Preference, { action: "test" }>) {
  const { conversationId } = webIdentity(session, "");
  const binding = input.binding;
  if (input.action === "disable") {
    await prisma.webCallSubscription.deleteMany({ where: { conversationId, binding } });
    return { enabled: false };
  }
  await pushPublicKey();
  const { subscription } = input;
  const endpointHash = createHash("sha256").update(subscription.endpoint).digest("hex");
  const expiresAt = new Date(Date.now() + input.days * 86400000);
  const data = { conversationId, binding, subscription, expiresAt, calls: input.calls, messages: input.messages };
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${conversationId}, 0))`;
    await tx.webCallSubscription.deleteMany({ where: { OR: [
      { expiresAt: { lt: new Date() } }, { conversationId, binding, endpointHash: { not: endpointHash } },
    ] } });
    await tx.webCallSubscription.upsert({ where: { endpointHash }, create: { endpointHash, ...data }, update: data });
    const stale = await tx.webCallSubscription.findMany({
      where: { conversationId }, select: { endpointHash: true }, orderBy: { expiresAt: "desc" }, skip: 4,
    });
    if (stale.length) await tx.webCallSubscription.deleteMany({
      where: { conversationId, endpointHash: { in: stale.map(row => row.endpointHash) } },
    });
  });
  return { enabled: true, expiresAt: expiresAt.getTime() };
}

// Deliver only the alert type. Message text, chat keys and contact details
// stay out of both the push payload and the lock screen.
type Alert = { kind: "message"; until: number } | { kind: "call"; until: number; id: string; video: boolean }
  | { kind: "test"; until: number; binding: string; endpointHash: string; testId: string };

export function testDeviceAlert(session: string, input: Extract<Preference, { action: "test" }>, deliver = sendNotification) {
  return sendAlerts(webIdentity(session, "").conversationId, {
    kind: "test", until: Date.now() + 60000, binding: input.binding, testId: input.testId,
    endpointHash: createHash("sha256").update(input.endpoint).digest("hex"),
  }, deliver);
}

async function sendAlerts(conversationId: string, alert: Alert, deliver: typeof sendNotification) {
  const isCall = alert.kind === "call";
  const devices = await prisma.webCallSubscription.findMany({
    where: { conversationId, expiresAt: { gt: new Date() }, ...(alert.kind === "test"
      ? { binding: alert.binding, endpointHash: alert.endpointHash, OR: [{ calls: true }, { messages: true }] }
      : isCall ? { calls: true } : { messages: true }) },
    take: 4,
  });
  if (!devices.length) return "missing";
  const vapidDetails = { subject: getPublicSiteUrl(), ...await keys() };
  const results = await Promise.all(devices.map(async device => {
    const parsed = subscriptionSchema.safeParse(device.subscription);
    const until = Math.min(alert.until, device.expiresAt.getTime());
    const remaining = Math.floor((until - Date.now()) / 1000);
    if (!parsed.success || remaining < 1 || (isCall && !ringingCall(alert.id))) return;
    // Keep the original call payload readable by existing service workers.
    const payload = JSON.stringify(isCall
      ? { id: alert.id, binding: device.binding, video: alert.video, until }
      : { kind: alert.kind, binding: device.binding, until, ...(alert.kind === "test" && { testId: alert.testId }) });
    try {
      await deliver(parsed.data, payload, {
        vapidDetails, TTL: isCall ? Math.min(45, remaining) : remaining, urgency: "high", timeout: 5000,
        topic: "incoming-store-" + alert.kind,
      });
      return "accepted";
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode;
      if (status === 410 || status === 404) {
        await prisma.webCallSubscription.deleteMany({ where: {
          endpointHash: device.endpointHash, binding: device.binding, expiresAt: device.expiresAt,
        } });
        return "missing";
      }
      console.warn("web_alert_push_failed", alert.kind, status || "unavailable");
      if (status === 401 || status === 403) return "unauthorized";
      if (status === 429) return "limited";
      return "failed";
    }
  }));
  return results[0] || "failed";
}

export async function pushCall(id: string, deliver = sendNotification) {
  const call = ringingCall(id);
  if (!call) return;
  const owner = await prisma.conversation.findFirst({
    where: { id: call.chat, channel: "WEB", botEnabled: false, assignedUserId: call.agent },
    select: { id: true },
  });
  if (owner) await sendAlerts(call.chat, { kind: "call", id, video: call.video, until: call.until }, deliver);
}

// Only the human send route schedules this after the first successful commit.
// Call history entries, bot replies, drafts and duplicate retries do not schedule it.
export async function pushAdvisorMessage(conversationId: string, messageId: string, deliver = sendNotification) {
  const message = await prisma.chatMessage.findFirst({
    where: {
      id: messageId, conversationId, conversation: { channel: "WEB" }, senderType: "AGENT",
      direction: "OUTBOUND", status: "sent",
      messageType: { in: ["TEXT", "IMAGE", "AUDIO", "VIDEO", "DOCUMENT"] },
    },
    select: { createdAt: true },
  });
  if (!message) return;
  await sendAlerts(conversationId, { kind: "message", until: message.createdAt.getTime() + 86400000 }, deliver);
}
