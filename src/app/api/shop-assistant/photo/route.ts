import { z } from "zod";
import { createSuperBotRateLimiter, superBotRateLimitClientKey } from "@/lib/super-bot-security";
import { saveWebAttachment } from "@/lib/web-voice";
import { cleanImage, readBounded } from "@/lib/astra-media-files";

export const runtime = "nodejs";
const uuid = z.string().uuid();
const limit = createSuperBotRateLimiter({ perClientLimit: 6, globalLimit: 40 });
let inProgress = 0;
export async function POST(request: Request) {
  const origin = URL.parse(request.headers.get("origin") || "");
  const session = uuid.safeParse(request.headers.get("x-web-session"));
  const key = uuid.safeParse(request.headers.get("x-web-request-id"));
  const error = (reason: string, status: number) => Response.json({ error: reason }, { status });
  if (!origin || origin.host !== request.headers.get("host") || !session.success || !key.success)
    return error("Origen o sesión inválidos.", 403);
  if (!request.body || !/^image\/(jpeg|png|webp)$/i.test(request.headers.get("content-type") ?? ""))
    return error("Selecciona una foto JPG, PNG o WebP.", 415);
  if (!limit.check(superBotRateLimitClientKey(request)).allowed || inProgress >= 3)
    return error("Espera un momento antes de subir otra foto.", 429);
  inProgress++;
  try {
    const bytes = await readBounded(new Response(request.body), 6 * 1024 * 1024).catch(() => null);
    if (!bytes) return error("El tamaño máximo es de 6 MB.", 413);
    const jpg = await cleanImage(bytes).catch(() => null);
    if (!jpg) return error("No se pudo leer la foto.", 400);
    const saved = await saveWebAttachment(session.data, key.data, Buffer.from(jpg.split(",")[1], "base64"), true);
    return Response.json(saved, { headers: { "Cache-Control": "private, no-store" } });
  } finally {
    inProgress--;
  }
}
