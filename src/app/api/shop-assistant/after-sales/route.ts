import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { activeWebContact, WebContactRequired } from "@/lib/web-inbox";
import { getSession } from "@/lib/auth";
import { afterSalesInput, caseStatus, openAfterSales } from "@/lib/astra-after-sales";
import { createSuperBotRateLimiter, superBotRateLimitClientKey } from "@/lib/super-bot-security";
const limit = createSuperBotRateLimiter({ perClientLimit: 12, globalLimit: 180 });
const respond = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
export async function GET(req: Request) {
  const session = z.string().uuid().safeParse(req.headers.get("x-web-session"));
  if (!session.success) return respond({}, 400);
  const [last, contact] = await Promise.all([caseStatus(session.data), activeWebContact(prisma, session.data)]);
  return respond({ last, hasContact: !!contact });
}
export async function POST(req: Request) {
  const origin = URL.parse(req.headers.get("origin") || "");
  if (
    !origin ||
    origin.host !== req.headers.get("host") ||
    !/^https?:$/.test(origin.protocol) ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    return respond({}, 403);
  if (!limit.check(superBotRateLimitClientKey(req)).allowed) return respond({}, 429);
  const parsed = afterSalesInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return respond(
      { error: "Revisa el código, la referencia y la descripción de la falla. Omite enlaces y datos personales." },
      400,
    );
  try {
    const user = await getSession();
    const result = await openAfterSales(parsed.data, user?.userId);
    return result ? respond(result) : respond({ error: "Ese envío ya se procesó. Revisa el chat." }, 409);
  } catch (error) {
    if (error instanceof WebContactRequired) return respond({ error: error.message }, error.statusCode);
    return respond({}, 503);
  }
}
