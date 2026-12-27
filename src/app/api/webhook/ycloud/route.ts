import { verifyHistoryMessage } from "@/lib/web-history-recovery";
import { decodeYCloudEvent, record, saveYCloudEvent, verifyYCloudSignature } from "@/lib/ycloud-events";

import { saveServiceReceipt } from "@/lib/ycloud-usage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BYTES = 512_000;

export async function POST(request: Request) {
  const secret = process.env.YCLOUD_WEBHOOK_SECRET?.trim();
  const from = process.env.YCLOUD_WHATSAPP_FROM?.trim();
  if (!secret || !from) return Response.json({ error: "YCloud sin configurar" }, { status: 503 });

  if (Number(request.headers.get("content-length")) > MAX_BYTES) {
    return Response.json({ error: "Evento demasiado grande" }, { status: 413 });
  }
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.length;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return Response.json({ error: "Evento demasiado grande" }, { status: 413 });
    }
    chunks.push(part.value);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!verifyYCloudSignature(raw, request.headers.get("ycloud-signature"), secret)) {
    return Response.json({ error: "Firma inválida" }, { status: 401 });
  }
  let payload;
  try {
    payload = record(JSON.parse(raw));
  } catch {
    return Response.json({ error: "Evento inválido" }, { status: 400 });
  }
  const event = decodeYCloudEvent(payload, from);
  try {
    // YCloud may send a price-only receipt without a contact or a message body.
    const counted = await saveServiceReceipt(payload, from);
    if (!event) return Response.json({ received: true, processed: counted });
    // Verification commands must not be copied into sales chat, AI prompts or inbox notifications.
    if (record(payload.whatsappInboundMessage).type === "text" && await verifyHistoryMessage(event)) {
      return Response.json({ received: true, processed: true });
    }
    const result = await saveYCloudEvent(event);
    return Response.json({ received: true, processed: true, ...result });
  } catch (error) {
    console.error("ycloud_event_failed", error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "No se pudo registrar el evento" }, { status: 503 });
  }
}
