import { z } from "zod";
import { getMessageCenterSession } from "@/lib/auth";
import { readWebPresence } from "@/lib/read-web-presence";

const ids = z.array(z.string().regex(/^web_[a-f0-9]{64}$/)).min(1).max(100);

export async function POST(request: Request) {
  const session = await getMessageCenterSession();
  if (!session) return new Response(null, { status: 403 });
  const input = ids.safeParse(await request.json().catch(() => null));
  if (!input.success) return new Response(null, { status: 400 });
  const states = await readWebPresence(input.data, session.role === "ASESOR" ? session.userId : undefined);
  return Response.json({ states, now: Date.now() }, { headers: { "Cache-Control": "private, no-store" } });
}
