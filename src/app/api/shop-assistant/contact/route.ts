import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { createShopAssistantLog } from "@/lib/shop-assistant-log";
import { activeWebContact, webContactSchema, webIdentity, WebPhoneConflict } from "@/lib/web-inbox";
import { contactHint } from "@/lib/web-contact";
import { createSuperBotRateLimiter, superBotRateLimitClientKey } from "@/lib/super-bot-security";

const saves = createSuperBotRateLimiter({ perClientLimit: 15, globalLimit: 300 });
const resumes = createSuperBotRateLimiter({ perClientLimit: 120, globalLimit: 1200 });

const resumeCookie = "super-web-contact";
const requestSchema = z.union([z.object({
  sessionId: z.string().uuid(), contact: webContactSchema, messengerToken: z.string().uuid().optional(),
  remember: z.boolean().optional(),
}).strict(), z.object({
  action: z.literal("resume"), sessionId: z.string().uuid(), phone: webContactSchema.shape.phone.optional(),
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
  const remember = resume || input.remember;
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
      // Only a browser capability can open history. A phone can narrow the
      // choice between a stale tab and its cookie, never grant access.
      const candidates = new Set(saved.success ? [sessionId, saved.data] : [sessionId]);
      for (const id of candidates) {
        const existing = await activeWebContact(prisma, id);
        if (existing && (!input.phone || existing.phone === input.phone)) return success(id);
      }
      return Response.json({ resumedSession: null }, { headers });
    }
    if (remember && saved.success && saved.data !== sessionId) {
      const previous = await activeWebContact(prisma, saved.data);
      if (previous?.phone === input.contact.phone) return success(saved.data);
    }
    if (!saves.check(client).allowed) {
      return Response.json({ error: "Espera un minuto antes de volver a intentarlo." }, { status: 429, headers });
    }
    // A retry or an edit updates the profile without posting a new customer message.
    const log = await createShopAssistantLog({ sessionId, userMessage: "" }, input.contact);
    return success(sessionId, log.createdAt);
  } catch (error) {
    if (error instanceof WebPhoneConflict) return Response.json({ error: error.message }, { status: 409, headers });
    return Response.json({ error: "No pudimos guardar tus datos. Inténtalo de nuevo." }, { status: 503, headers });
  }
}
