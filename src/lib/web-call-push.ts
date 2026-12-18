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
  z.object({ action: z.literal("enable"), binding: z.string().uuid(), subscription: subscriptionSchema }),
  z.object({ action: z.literal("disable"), binding: z.string().uuid() }),
]);

async function keys() {
  const file = process.env.WEB_PUSH_FILE || path.join(homedir(), ".importadora", "web-push.json");
  return z.object({ publicKey: key(87), privateKey: key(43) }).parse(JSON.parse(await readFile(file, "utf8")));
}
export async function pushPublicKey() { return (await keys()).publicKey; }

export async function saveCallPreference(session: string, input: z.infer<typeof preferenceSchema>) {
  const { conversationId } = webIdentity(session, "");
  const binding = input.binding;
  if (input.action === "disable") {
    await prisma.webCallSubscription.deleteMany({ where: { conversationId, binding } });
    return { enabled: false };
  }
  await pushPublicKey();
  const { subscription } = input;
  const endpointHash = createHash("sha256").update(subscription.endpoint).digest("hex");
  const expiresAt = new Date(Date.now() + 86400000);
  const data = { conversationId, binding, subscription, expiresAt };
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

// Delivery failure must not prevent answering in the foreground. No session
// token, name, SDP or TURN credentials ever enter a notification.
export async function pushCall(id: string, deliver = sendNotification) {
  const call = ringingCall(id);
  if (!call) return;
  const devices = await prisma.webCallSubscription.findMany({
    where: { conversationId: call.chat, expiresAt: { gt: new Date() } }, take: 4,
  });
  if (!devices.length) return;
  const vapidDetails = { subject: getPublicSiteUrl(), ...await keys() };
  const owner = await prisma.conversation.findFirst({
    where: { id: call.chat, channel: "WEB", botEnabled: false, assignedUserId: call.agent },
    select: { id: true },
  });
  if (!owner || !ringingCall(id)) return;
  await Promise.all(devices.map(async device => {
    const parsed = subscriptionSchema.safeParse(device.subscription);
    const remaining = Math.floor((call.until - Date.now()) / 1000);
    if (!parsed.success || remaining < 1) return;
    const payload = JSON.stringify({ id, binding: device.binding, video: call.video, until: call.until });
    try {
      await deliver(parsed.data, payload, {
        vapidDetails, TTL: Math.min(45, remaining), urgency: "high", timeout: 5000, topic: "incoming-store-call",
      });
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode;
      if (status === 410 || status === 404) {
        await prisma.webCallSubscription.deleteMany({ where: {
          endpointHash: device.endpointHash, binding: device.binding, expiresAt: device.expiresAt,
        } });
      } else console.warn("web_call_push_failed", status || "unavailable");
    }
  }));
}
