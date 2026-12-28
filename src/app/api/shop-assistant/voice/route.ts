import { WebContactRequired } from "@/lib/web-inbox";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { createSuperBotRateLimiter, superBotRateLimitClientKey } from "@/lib/super-bot-security";
import { convertRecordedAudio } from "@/lib/recorded-audio";
import { saveVoice, voiceResponse } from "@/lib/web-voice";

export const runtime = "nodejs";
const uuid = z.string().uuid();
const headers = { "Cache-Control": "private, no-store" };
const limit = createSuperBotRateLimiter({ perClientLimit: 8, globalLimit: 60 });
const maxBytes = 6 * 1024 * 1024;
let processing = 0;

function error(message: string, status: number) {
  return Response.json({ error: message }, { status, headers });
}

export async function GET(request: Request) {
  const session = uuid.safeParse(request.headers.get("x-web-session"));
  const id = new URL(request.url).searchParams.get("id");
  if (!session.success || !id || !/^voice-[a-f0-9]{64}$/.test(id)) return new Response(null, { status: 404, headers });
  const log = await prisma.shopAssistantLog.findFirst({
    where: { id, sessionId: session.data, intent: "web-voice" }, select: { id: true },
  });
  if (!log) return new Response(null, { status: 404, headers });
  return voiceResponse(id, request);
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get("host")) {
    return error("Origen no autorizado.", 403);
  }
  const session = uuid.safeParse(request.headers.get("x-web-session"));
  const key = uuid.safeParse(request.headers.get("x-web-request-id"));
  if (!session.success || !key.success || !request.body) return error("Revisa la grabación.", 400);
  const mime = request.headers.get("content-type")?.split(";")[0].toLowerCase();
  if (mime !== "audio/webm" && mime !== "audio/ogg" && mime !== "audio/mp4") return error("Formato no compatible.", 415);
  if (!limit.check(superBotRateLimitClientKey(request)).allowed || processing >= 3) {
    return error("Espera un momento antes de reenviar el audio.", 429);
  }
  const tooLarge = () => error("El audio supera los 6 MB. Graba una nota más corta.", 413);
  if (Number(request.headers.get("content-length")) > maxBytes) return tooLarge();
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > maxBytes) { await reader.cancel(); return tooLarge(); }
    parts.push(value);
  }
  const bytes = Buffer.concat(parts);
  const container = mime === "audio/webm" && bytes.subarray(0, 4).toString("hex") === "1a45dfa3" ? "webm"
    : mime === "audio/ogg" && bytes.toString("ascii", 0, 4) === "OggS" ? "ogg"
    : mime === "audio/mp4" && bytes.toString("ascii", 4, 8) === "ftyp" ? "mp4" : null;
  if (!container) return error("Grabación no válida. Vuelve a grabar la nota.", 400);
  if (processing >= 3) return error("Espera un momento y vuelve a enviar el audio.", 429);
  processing++;
  try {
    const mp3 = await convertRecordedAudio(bytes, "mp3", container).catch(() => null);
    if (!mp3 || mp3.length < 512) return error("No se pudo leer la nota. Vuelve a grabarla.", 400);
    return Response.json(await saveVoice(session.data, key.data, mp3), { headers });
  } catch (cause) {
    if (cause instanceof WebContactRequired) return error(cause.message, cause.statusCode);
    return error("No se pudo enviar la nota de voz. Inténtalo de nuevo.", 503);
  } finally {
    processing--;
  }
}
