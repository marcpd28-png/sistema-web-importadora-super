import { WebContactRequired } from "@/lib/web-inbox";
import { provinceError, webOrderInput } from "@/lib/web-order";
import { submitWebOrder, WebOrderConflict } from "@/lib/web-order-service";
import { after } from "next/server";
import { registerWebOrderQuote } from "@/lib/web-order-erp-quote";

export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get("host") ||
      !request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Origen no autorizado." }, { status: 403, headers });
  }
  const input = webOrderInput.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: input.error.issues.some(issue=>issue.path[0]==="shalom")
    ? provinceError : "Revisa los productos y las cantidades del pedido." }, { status: 400, headers });
  try {
    const result = await submitWebOrder(input.data);
    if (input.data.confirmOrder && !result.message.webOrder.shippingPending) after(async () => {
      await registerWebOrderQuote(input.data.sessionId, result.message.webOrder.number)
        .catch(() => console.warn("[WEB_ORDER_QUOTE] La cotización del pedido requiere revisión."));
    });
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof WebContactRequired) return Response.json({ error: error.message }, { status: error.statusCode, headers });
    if (error instanceof WebOrderConflict) return Response.json({ error: error.message }, { status: 409, headers });
    console.error("[WEB_ORDER_ERROR]", error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "No pudimos confirmar el envío. Vuelve a intentarlo." }, { status: 503, headers });
  }
}
