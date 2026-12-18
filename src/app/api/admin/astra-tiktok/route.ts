import { publicationStatus } from "@/lib/astra-posts";
import { getMessagingOwnerSession } from "@/lib/auth";
import { tiktokStatus } from "@/lib/astra-tiktok";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const json = (body: object, status = 200) => Response.json(body, { headers, status });
const denied = () => json({ error: "No autorizado." }, 403);

// Status only. This panel does not initiate or complete TikTok authorization.
export async function GET(request: Request) {
  const session = await getMessagingOwnerSession();
  if (!session) return denied();
  const params = new URL(request.url).searchParams;
  if (params.has("state") || params.has("code") || params.has("error")) return denied();
  const { tt1, tt2 } = await tiktokStatus();
  return json({ tt1, tt2, publications: await publicationStatus() });
}
