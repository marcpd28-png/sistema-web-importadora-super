import { z } from "zod";
import { getMessageCenterSession } from "@/lib/auth";
import { countOnlineCustomers, readWebPresence } from "@/lib/read-web-presence";

const ids = z.array(z.string().regex(/^web_[a-f0-9]{64}$/)).max(100);

export async function POST(request: Request) {
  const session = await getMessageCenterSession();
  if (!session) return new Response(null, { status: 403 });
  const input = ids.safeParse(await request.json().catch(() => null));
  const count = new URL(request.url).searchParams.get("count") === "1";
  if (!input.success || (!count && !input.data.length)) return new Response(null, { status: 400 });
  const advisor = session.role === "ASESOR" ? session.userId : undefined;
  const now = new Date();
  const [states, onlineCount] = await Promise.all([
    input.data.length ? readWebPresence(input.data, advisor) : {},
    count ? countOnlineCustomers(now, advisor) : undefined,
  ]);
  return Response.json({ states, onlineCount, now: now.getTime() }, { headers: { "Cache-Control": "private, no-store" } });
}
