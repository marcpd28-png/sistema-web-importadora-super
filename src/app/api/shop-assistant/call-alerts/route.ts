import { z } from "zod";
import { preferenceSchema, pushPublicKey, saveCallPreference, testDeviceAlert } from "@/lib/web-call-push";
import { createSuperBotRateLimiter, superBotRateLimitClientKey } from "@/lib/super-bot-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const limit = createSuperBotRateLimiter({ perClientLimit: 25, globalLimit: 500 });
const tests = createSuperBotRateLimiter({ perClientLimit: 4, globalLimit: 60, windowMs: 60000 });
const error = (status: number) => Response.json({ error: "No se pudieron actualizar los avisos." }, { status, headers });

export async function GET() {
  try { return Response.json({ publicKey: await pushPublicKey() }, { headers }); }
  catch { return error(503); }
}

export async function POST(request: Request) {
  const session = z.string().uuid().safeParse(request.headers.get("x-web-session"));
  const origin = request.headers.get("origin");
  if (!session.success || !origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get("host") ||
      !/^application\/json\b/i.test(request.headers.get("content-type") || "")) return error(403);
  if (!limit.check(superBotRateLimitClientKey(request)).allowed) return error(429);
  if (!request.body || Number(request.headers.get("content-length")) > 4096) return error(413);
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 4096) { await reader.cancel(); return error(413); }
    parts.push(value);
  }
  try {
    const data = preferenceSchema.parse(JSON.parse(Buffer.concat(parts).toString()));
    if (data.action === "test") {
      if (!tests.check(superBotRateLimitClientKey(request)).allowed) return error(429);
      return Response.json({ result: await testDeviceAlert(session.data, data) }, { headers });
    }
    return Response.json(await saveCallPreference(session.data, data), { headers });
  } catch (cause) {
    return error(cause instanceof SyntaxError || cause instanceof z.ZodError ? 400 : 503);
  }
}
