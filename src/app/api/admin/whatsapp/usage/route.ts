import { getMessageCenterSession } from "@/lib/auth";
import { whatsAppUsage } from "@/lib/ycloud-usage";

export async function GET() {
  if (!await getMessageCenterSession()) return Response.json({ error: "No autorizado." }, { status: 403 });
  const usage = await whatsAppUsage();
  return Response.json(usage, { status: usage ? 200 : 503, headers: { "Cache-Control": "private, no-store" } });
}
