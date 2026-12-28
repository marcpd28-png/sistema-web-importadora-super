import { createHash, createHmac, randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "./prisma";
import { activeWebSession } from "./web-chat";
import { activeWebContact, webContactSchema, webIdentity } from "./web-inbox";
import { phone, type YCloudEvent } from "./ycloud-events";
import { createSuperBotRateLimiter, superBotRateLimitClientKey } from "./super-bot-security";

const starts = createSuperBotRateLimiter({ perClientLimit: 8, globalLimit: 120 });
const checks = createSuperBotRateLimiter({ perClientLimit: 60, globalLimit: 600 });
const minute = 60_000;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const phoneKey = (number: string) => createHmac("sha256", process.env.AUTH_SECRET!)
  .update("web-history:v1:" + number).digest("hex");
const secret = () => randomBytes(24).toString("hex");
const actions = z.discriminatedUnion("action", [
  z.object({ action: z.literal("link"), phone: webContactSchema.shape.phone }).strict(),
  z.object({ action: z.literal("recover"), phone: webContactSchema.shape.phone }).strict(),
  z.object({ action: z.literal("check"), browser: z.string().regex(/^[0-9a-f]{48}$/) }).strict(),
]);
const message = (link: boolean) => "Super Bot | Autorizo " +
  (link ? "vincular este chat a mi WhatsApp" : "abrir mi historial en el navegador que inició la solicitud") +
  ". No enviar si no lo solicité. Ref: ";

// Only called after the webhook has verified the signature, business number and event type.
// Neither the chat credential nor the browser's redemption secret travels over WhatsApp.
export async function verifyHistoryMessage(event: YCloudEvent) {
  if (!event.inbound || !event.number || event.messageType !== "TEXT") return false;
  const prefix = [message(true), message(false)].find(value => event.content.startsWith(value));
  if (!prefix) return false;
  const token = event.content.slice(prefix.length);
  if (!/^[0-9a-f]{48}$/.test(token)) return false;
  if (!process.env.AUTH_SECRET || event.timestamp.getTime() < Date.now() - 5 * minute) return true;
  // A verified link can finish even when WhatsApp replaced or closed the tab.
  // Recovery still requires redemption by the browser that initiated it.
  await prisma.$transaction(async tx => {
    const verified = await tx.webHistoryCheck.updateMany({
      where: { challengeHash: digest(token), phoneHash: phoneKey(event.number),
        logId: prefix === message(true) ? { not: null } : null,
        confirmed: false, expiresAt: { gt: new Date() } },
      data: { confirmed: true },
    });
    if (!verified.count) return;
    if (prefix === message(true)) {
      const check = await tx.webHistoryCheck.findUnique({ where: { challengeHash: digest(token) } });
      if (check?.logId) await finishHistory(tx, check, new Date());
      return;
    }
    // The signed inbound number, never the typed form, authorizes a first
    // recovery. Only the unique active web chat can be linked, not its archives.
    const owner = await tx.conversation.findUnique({
      where: { webInboxPhone: event.number, channel: "WEB" }, select: { id: true },
    });
    if (!owner) return;
    const sessionId = await activeWebSession(owner.id, tx);
    if (!sessionId) return;
    const contact = await tx.shopAssistantLog.findFirst({
      where: { sessionId, intent: "web-contact" }, select: { id: true },
    });
    if (contact) await finishHistory(tx, { phoneHash: phoneKey(event.number), logId: contact.id }, new Date());
  });
  return true;
}

const reply = (body: object, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const fail = (error: string, status = 400) => reply({ error }, status);
const unavailable = () => fail("No se pudo verificar por WhatsApp. Vuelve a intentarlo más tarde.", 503);
const missing = () => fail("No encontramos un chat activo para ese WhatsApp. Revisa el número e inténtalo de nuevo.", 404);

async function redeem(browser: string) {
  const browserHash = digest(browser);
  return prisma.$transaction(async tx => {
    const check = await tx.webHistoryCheck.findUnique({ where: { browserHash } });
    const now = new Date();
    if (!check || check.expiresAt <= now) return fail("Solicitud vencida. Inicia una nueva verificación.", 410);
    if (!check.confirmed) return reply({ pending: true }, 202);
    const used = await tx.webHistoryCheck.deleteMany({ where: { browserHash, confirmed: true, expiresAt: { gt: now } } });
    if (!used.count) return fail("Esta solicitud ya no está disponible.", 410);
    return finishHistory(tx, check, now);
  });
}

async function finishHistory(tx: import("@prisma/client").Prisma.TransactionClient,
  check: { phoneHash: string; logId: string | null }, now: Date) {
  const { phoneHash } = check;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"history:" + phoneHash}, 0))`;
  const binding = await tx.webHistoryBinding.findUnique({ where: { phoneHash } });
  if (!check.logId && (!binding || +binding.verifiedAt < +now - 90 * 86400000)) return missing();
  const logId = check.logId ?? binding!.logId;
  const log = await tx.shopAssistantLog.findUnique({ where: { id: logId }, select: { sessionId: true, intent: true } });
  if (!log?.sessionId || log.intent !== "web-contact") return missing();
  const { conversationId } = webIdentity(log.sessionId, "");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${conversationId}, 0))`;
  const contact = await activeWebContact(tx, log.sessionId);
  if (!contact?.phone || phoneKey(contact.phone) !== phoneHash) return missing();
  if (check.logId) {
    if (binding && binding.conversationId !== conversationId && +binding.verifiedAt >= +now - 90 * 86400000) {
      const previous = await tx.conversation.findUnique({
        where: { id: binding.conversationId }, select: { contact: { select: { phone: true } } },
      });
      if (previous?.contact.phone === contact.phone) {
        return fail("Continúa en el navegador donde iniciaste el chat.", 409);
      }
    }
    await tx.webHistoryBinding.deleteMany({ where: { conversationId, phoneHash: { not: phoneHash } } });
    await tx.webHistoryBinding.upsert({ where: { phoneHash }, create: { phoneHash, conversationId, logId, verifiedAt: now },
      update: { conversationId, logId, verifiedAt: now } });
    return reply({ linked: true });
  }
  if (binding?.conversationId !== conversationId) return missing();
  const refreshed = await tx.webHistoryBinding.updateMany({
    where: { phoneHash, conversationId, logId }, data: { verifiedAt: now },
  });
  return refreshed.count ? reply({ sessionId: log.sessionId }) : missing();
}

export async function historyRecovery(request: Request) {
  const origin = URL.parse(request.headers.get("origin") || "");
  if (!origin || origin.host !== request.headers.get("host") ||
    !request.headers.get("content-type")?.startsWith("application/json")) return fail("Origen no válido.", 403);
  if (Number(request.headers.get("content-length")) > 1024) return fail("Solicitud demasiado grande.", 413);
  const sender = phone(process.env.YCLOUD_WHATSAPP_FROM);
  if (!process.env.AUTH_SECRET || !process.env.YCLOUD_WEBHOOK_SECRET?.trim() || !sender) return unavailable();
  const parsed = actions.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Revisa tu número. En Perú usa 9 dígitos. Para otro país incluye el prefijo con +.");
  const input = parsed.data;
  const limiter = input.action === "check" ? checks : starts;
  if (!limiter.check(superBotRateLimitClientKey(request)).allowed) return fail("Espera un minuto antes de reintentar.", 429);
  try {
    if (input.action === "check") return await redeem(input.browser);
    if (!input.phone) return fail("Ingresa tu número de WhatsApp.");
    const link = input.action === "link";
    let logId: string | null = null;
    if (link) {
      const session = z.string().uuid().safeParse(request.headers.get("x-web-session"));
      if (!session.success) return fail("Abre tu chat original.", 403);
      const contact = await activeWebContact(prisma, session.data);
      const log = await prisma.shopAssistantLog.findFirst({
        where: { sessionId: session.data, intent: "web-contact" }, select: { id: true },
      });
      if (!log || contact?.phone !== input.phone) return fail("Primero guarda este número en «Mis datos de contacto».");
      const linked = await prisma.webHistoryBinding.findUnique({ where: { phoneHash: phoneKey(input.phone) } });
      if (linked?.conversationId === webIdentity(session.data, "").conversationId &&
        +linked.verifiedAt >= Date.now() - 90 * 86400000) return reply({ linked: true });
      logId = log.id;
    }
    // The start response is identical for every valid number, linked or not.
    const browser = secret(), token = secret();
    const expiresAt = new Date(Date.now() + 5 * minute);
    await prisma.webHistoryCheck.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    await prisma.webHistoryCheck.create({ data: {
      challengeHash: digest(token), browserHash: digest(browser), phoneHash: phoneKey(input.phone), logId, expiresAt,
    } });
    return reply({ browser, url: "https://wa.me/" + sender.slice(1) + "?text=" + encodeURIComponent(message(link) + token) });
  } catch { return unavailable(); }
}
