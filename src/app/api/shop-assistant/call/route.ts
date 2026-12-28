import { WebContactRequired } from "@/lib/web-inbox";
import { z } from "zod";
import { after } from "next/server";
import { pushCall } from "@/lib/web-call-push";
import { getMessageCenterSession } from "@/lib/auth";
import { ConversationAssignmentError } from "@/lib/conversation-assignment";
import { createSuperBotRateLimiter, superBotRateLimitClientKey } from "@/lib/super-bot-security";
import { CallError, signal, signalSchema } from "@/lib/web-calls";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const starts = createSuperBotRateLimiter({ perClientLimit: 4, globalLimit: 40 });
const callbacks = createSuperBotRateLimiter({ perClientLimit: 3, globalLimit: 80 });
const signals = createSuperBotRateLimiter({ perClientLimit: 500, globalLimit: 6000 });
const error = (message: string, status: number) => Response.json({ error: message }, { status, headers });

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get("host") ||
      !/^application\/json\b/i.test(request.headers.get("content-type") || "")) {
    return error("Origen no autorizado.", 403);
  }
  const key = superBotRateLimitClientKey(request);
  if (!signals.check(key).allowed) return error("Demasiadas solicitudes.", 429);
  if (!request.body || Number(request.headers.get("content-length")) > 49152) return error("Solicitud no válida.", 413);
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 49152) { await reader.cancel(); return error("Solicitud no válida.", 413); }
    parts.push(value);
  }
  try {
    const input = signalSchema.parse(JSON.parse(Buffer.concat(parts).toString()));
    const session = request.headers.get("x-web-session");
    if (session !== null) {
      if (!z.string().uuid().safeParse(session).success) return error("Sesión no válida.", 403);
      if (input.action === "start" && !starts.check(key).allowed) return error("Espera un minuto para volver a llamar.", 429);
      return Response.json(await signal(input, { session }), { headers });
    }
    const user = await getMessageCenterSession();
    if (!user) return error("No autorizado.", 403);
    if (input.action === "dial" && !callbacks.check(input.chat).allowed) {
      return error("Espera un minuto antes de volver a llamar a este cliente.", 429);
    }
    const result = await signal(input, { agent: user.userId, name: user.name });
    if (input.action === "dial" && "id" in result) {
      after(() => pushCall(result.id).catch(() => console.warn("web_call_push_unavailable")));
    }
    return Response.json(result, { headers });
  } catch (cause) {
    if (cause instanceof WebContactRequired) return error(cause.message, cause.statusCode);
    if (cause instanceof ConversationAssignmentError) return error(cause.message, cause.statusCode);
    if (cause instanceof CallError) return error(cause.message, cause.status);
    if (cause instanceof SyntaxError || cause instanceof z.ZodError) return error("Solicitud no válida.", 400);
    return error("No se pudo conectar la llamada. Intenta de nuevo.", 503);
  }
}
