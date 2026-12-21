import { z } from "zod";
import { getMessageCenterSession } from "@/lib/auth";
import { channels } from "@/lib/astra-policy";
import { pendingQuote, completeQuote } from "@/lib/astra-quote";
import { WebOrderConflict } from "@/lib/web-order-service";

const chat = z.object({ channel: z.enum(channels), conversationId: z.string().min(1).max(250) });
const quote = chat
  .extend({ id: z.string().min(1).max(180), cents: z.number().int().min(0).max(9999999).optional() })
  .strict();
const error = (message: string, status = 403) => Response.json({ error: message }, { status });

export async function GET(request: Request) {
  const session = await getMessageCenterSession();
  if (!session) return error("No autorizado.");
  const key = chat.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!key.success) return error("Chat inválido.", 400);
  try {
    return Response.json(await pendingQuote(key.data, session), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return error("Cotización no disponible.");
  }
}
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (
    !origin ||
    !URL.canParse(origin) ||
    new URL(origin).host !== request.headers.get("host") ||
    !request.headers.get("content-type")?.startsWith("application/json")
  )
    return error("Solicitud inválida.");
  const session = await getMessageCenterSession();
  if (!session) return error("No autorizado.");
  const body = quote.safeParse(await request.json().catch(() => null));
  if (!body.success) return error("Revisa los datos de la cotización.", 400);
  const { channel, conversationId, id, cents } = body.data;
  try {
    const message = await completeQuote({ channel, conversationId }, session, id, cents);
    return Response.json({ message });
  } catch (e) {
    return error(
      e instanceof WebOrderConflict ? e.message : "No se pudo completar. Revisa el pedido antes de reintentar.",
      409,
    );
  }
}
