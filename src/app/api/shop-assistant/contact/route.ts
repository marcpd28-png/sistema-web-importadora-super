import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { createShopAssistantLog } from "@/lib/shop-assistant-log";
import { activeWebSession } from "@/lib/web-chat";
import { activeWebContact, webContactLogId, webContactSchema, webIdentity, WebPhoneConflict } from "@/lib/web-inbox";
import { contactHint, webDisplayName, type WebContact } from "@/lib/web-contact";
import { createSuperBotRateLimiter, superBotRateLimitClientKey } from "@/lib/super-bot-security";

const saves = createSuperBotRateLimiter({ perClientLimit: 15, globalLimit: 300 });
const resumes = createSuperBotRateLimiter({ perClientLimit: 120, globalLimit: 1200 });
// Allow a burst of tabs before the first response sets the shared cookie.
const deviceAttempts = createSuperBotRateLimiter({ perClientLimit: 30, globalLimit: 300 });

// The normalized phone selects a single active WEB conversation. Match the
// complete name within it, never search by name or change the stored profile.
const nameKey = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase()
  .normalize("NFD").replace(/[\u0301\u0308]/g, "").normalize("NFC");

async function openRegisteredChat(sessionId: string, contact: WebContact) {
  const owner = await prisma.conversation.findUnique({
    where: { webInboxPhone: contact.phone, channel: "WEB" }, select: { id: true },
  });
  if (!owner || owner.id === webIdentity(sessionId, "").conversationId) return null;
  // Do not turn a profile edit in another active chat into a session switch.
  if (await activeWebContact(prisma, sessionId)) throw new WebPhoneConflict();
  if (!deviceAttempts.check(owner.id).allowed) return "limited";
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${owner.id}, 0))`;
    const current = await tx.conversation.findUnique({
      where: { id: owner.id, channel: "WEB", webInboxPhone: contact.phone },
      select: { contact: { select: { name: true, phone: true } } },
    });
    if (!current || current.contact.phone !== contact.phone ||
        nameKey(webDisplayName(current.contact.name)) !== nameKey(contact.name)) throw new WebPhoneConflict();
    const original = await activeWebSession(owner.id, tx);
    if (!original) throw new Error("Original web session unavailable");
    return original;
  });
}

const resumeCookie = "super-web-contact";

// Only repair the contact already bound to this browser's original session.
async function restoreLegacyContact(sessionId: string, expectedPhone?: string) {
  const { conversationId, externalId } = webIdentity(sessionId, "");
  const where = { id: conversationId, channel: "WEB" as const, AND: [{ webInboxPhone: null }],
    contact: { is: { channel: "WEB" as const, externalId } } };
  if (!await prisma.conversation.findUnique({ where, select: { id: true } })) return false;
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${conversationId}, 0))`;
    const chat = await tx.conversation.findUnique({ where, select: { contact: { select: { id: true, name: true, phone: true } } } });
    if (!chat) {
      const current = await activeWebContact(tx, sessionId);
      return !!current && (!expectedPhone || current.phone === expectedPhone);
    }
    const parsed = webContactSchema.safeParse({ name: webDisplayName(chat.contact.name), phone: chat.contact.phone });
    if (!parsed.success) return false;
    const { phone } = parsed.data;
    if (expectedPhone && expectedPhone !== phone) return false;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"web-phone:" + phone}, 0))`;
    if (await tx.conversation.findUnique({ where: { webInboxPhone: phone }, select: { id: true } })) return parsed.data;
    await tx.chatContact.update({ where: { id: chat.contact.id }, data: { phone, phoneNormalized: phone.slice(1) } });
    await tx.conversation.update({ where: { id: conversationId }, data: { webInboxPhone: phone } });
    await tx.shopAssistantLog.upsert({ where: { id: webContactLogId(conversationId) }, update: {},
      create: { id: webContactLogId(conversationId), sessionId, userMessage: "", intent: "web-contact" } });
    return true;
  });
}
const requestSchema = z.union([z.object({
  sessionId: z.string().uuid(), contact: webContactSchema, messengerToken: z.string().uuid().optional(),
  remember: z.boolean().optional(), recoverOnly: z.literal(true).optional(),
}).strict(), z.object({
  action: z.literal("resume"), sessionId: z.string().uuid(), phone: webContactSchema.shape.phone.optional(),
  useRegisteredContact: z.literal(true).optional(), privateLink: z.literal(true).optional(),
}).strict()]);

export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  const origin = request.headers.get("origin");
  if (!origin || URL.canParse(origin) === false || new URL(origin).host !== request.headers.get("host") ||
      !request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Origen no autorizado." }, { status: 403, headers });
  }
  const client = superBotRateLimitClientKey(request);
  if (!resumes.check(client).allowed) {
    return Response.json({ error: "Espera un minuto antes de volver a intentarlo." }, { status: 429, headers });
  }
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: contactHint }, { status: 400, headers });
  const input = parsed.data;
  const { sessionId } = input;
  const resume = "action" in input;
  const remember = resume ? !input.privateLink : input.remember;
  function success(id: string, createdAt?: Date) {
    const response = NextResponse.json({
      chatCode: webIdentity(id, "").code, userMessage: "", text: "", createdAt,
      ...(resume || id !== sessionId ? { resumedSession: id } : {}),
    }, { headers });
    // Keep only the browser's private capability, never a name or phone.
    if (remember) response.cookies.set(resumeCookie, id, {
      path: "/api/shop-assistant/contact", httpOnly: true, sameSite: "strict",
      secure: process.env.NODE_ENV === "production", maxAge: 365 * 86400,
    });
    return response;
  }
  try {
    const cookies = new NextRequest(request.url, { headers: request.headers }).cookies;
    const saved = z.string().uuid().safeParse(cookies.get(resumeCookie)?.value);
    if (resume) {
      // Passive tab synchronization never opens history by phone alone.
      const candidates = new Set(remember && saved.success ? [sessionId, saved.data] : [sessionId]);
      for (const id of candidates) {
        const existing = await activeWebContact(prisma, id);
        if (existing && (!input.phone || existing.phone === input.phone)) return success(id);
      }
      for (const id of candidates) {
        const restored = await restoreLegacyContact(id, input.phone);
        if (restored === true) return success(id);
        if (restored && input.useRegisteredContact && !input.privateLink && id === sessionId) {
          try {
            const original = await openRegisteredChat(id, restored);
            if (original === "limited") return Response.json({ error: "Espera un minuto antes de volver a intentarlo." }, { status: 429, headers });
            if (original) return success(original);
          } catch (error) {
            if (!(error instanceof WebPhoneConflict)) throw error;
          }
        }
      }
      return Response.json({ resumedSession: null }, { headers });
    }
    if (remember && saved.success && saved.data !== sessionId) {
      const previous = await activeWebContact(prisma, saved.data);
      if (previous?.phone === input.contact.phone) return success(saved.data);
    }
    const recover = async () => {
      const original = await openRegisteredChat(sessionId, input.contact);
      if (original === "limited") return Response.json({
        error: "Espera un minuto antes de volver a intentarlo.",
      }, { status: 429, headers });
      return original ? success(original) : null;
    };
    if (remember) {
      const existing = await recover();
      if (existing) return existing;
    }
    if (input.recoverOnly) return Response.json({ error: "Confirma los datos para continuar en este chat." }, { status: 409, headers });
    if (!saves.check(client).allowed) {
      return Response.json({ error: "Espera un minuto antes de volver a intentarlo." }, { status: 429, headers });
    }
    // A retry or an edit updates the profile without posting a new customer message.
    try {
      const log = await createShopAssistantLog({ sessionId, userMessage: "" }, input.contact);
      return success(sessionId, log.createdAt);
    } catch (error) {
      // Another browser may have finished registering this phone after lookup.
      if (remember && error instanceof WebPhoneConflict) {
        const existing = await recover();
        if (existing) return existing;
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof WebPhoneConflict) return Response.json({
      error: !resume && remember
        ? "Revisa que el celular y el nombre completo coincidan con los que usaste al iniciar el chat."
        : error.message,
    }, { status: 409, headers });
    return Response.json({ error: "No pudimos guardar tus datos. Inténtalo de nuevo." }, { status: 503, headers });
  }
}
