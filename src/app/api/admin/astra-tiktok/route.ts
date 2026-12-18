import { publicationStatus } from "@/lib/astra-posts";
import { cookies } from "next/headers";
import { getMessagingOwnerSession } from "@/lib/auth";
import { createSuperBotRateLimiter } from "@/lib/super-bot-security";
import { finishTikTok, home, setTikTokApp, slotSchema, startTikTok, tiktokStatus } from "@/lib/astra-tiktok";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const json = (body: object, status = 200) => Response.json(body, { headers, status });
const denied = () => json({ error: "No autorizado." }, 403);
const limit = createSuperBotRateLimiter({ perClientLimit: 10, globalLimit: 50 });
const cookie = "__Host-astra-videos";

export async function POST(request: Request) {
  const session = await getMessagingOwnerSession();
  if (!session || request.headers.get("origin") !== home || request.headers.get("host") !== new URL(home).host ||
      !request.headers.get("content-type")?.startsWith("application/json")) return denied();
  if (!limit.check(session.userId).allowed) return json({ error: "Vuelve a intentar en un minuto." }, 429);
  try {
    const body = await request.json();
    if (body.action === "configure") {
      await setTikTokApp(body);
      return json({ ...await tiktokStatus(), publications: await publicationStatus() });
    }
    if (body.action !== "start") return denied();
    const { proof, url } = await startTikTok(session.userId, slotSchema.parse(body.slot));
    (await cookies()).set(cookie, proof, { secure: true, httpOnly: true, sameSite: "lax", path: "/", maxAge: 600 });
    return json({ url });
  } catch { return json({ error: "Revisa la configuración de la aplicación de TikTok." }, 400); }
}

export async function GET(request: Request) {
  const session = await getMessagingOwnerSession();
  if (!session) return denied();
  const params = new URL(request.url).searchParams;
  if (!params.has("state") && !params.has("code") && !params.has("error")) return json({ ...await tiktokStatus(), publications: await publicationStatus() });
  const jar = await cookies();
  const proof = jar.get(cookie)?.value || "";
  const ok = await finishTikTok(session.userId, params.get("state") || "", proof, params.get("code") || "").catch(() => false);
  jar.set(cookie, "", { secure: true, httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
  const location = home + "/admin/mensajes/astra?publicaciones=" + (ok ? "conectada" : "revisar");
  return new Response(null, { status: 303, headers: { ...headers, Location: location } });
}
