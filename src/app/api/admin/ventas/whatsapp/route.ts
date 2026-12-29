import { getMessageCenterSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { privateHeaders } from "@/lib/erp-quote-document";
import { confirmedSales, readConfirmedSale } from "@/lib/confirmed-sale";

const json = (body: unknown, status = 200) => Response.json(body, { headers: privateHeaders, status });

export async function GET(request: Request) {
  const actor = await getMessageCenterSession();
  if (!actor) return json(null, 403);
  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  const now = new Date();
  const where = confirmedSales(now);
  if (!id) {
    if (actor.role !== "ADMIN") return json(null, 403);
    // Server time gives a clean cutover on installation, without historical sends.
    if (!params.has("since")) return json({ now: +now });
    const since = Number(params.get("since"));
    const after = params.get("after") || "";
    if (!Number.isSafeInteger(since) || since <= 0 || since > +now || after.length > 200) return json(null, 400);
    const rows = await prisma.astraSale.findMany({
      where: { ...where, OR: [{ confirmedAt: { gt: new Date(since) } },
        { confirmedAt: new Date(since), orderId: { gt: after } }] },
      select: { orderId: true, confirmedAt: true }, orderBy: [{ confirmedAt: "asc" }, { orderId: "asc" }], take: 50,
    });
    return json({ rows: rows.map(row => ({ id: row.orderId, at: row.confirmedAt!.getTime() })) });
  }
  if (id.length > 200) return json(null, 400);
  const sale = await readConfirmedSale(id, now, actor.role === "ADMIN" ? null : actor.userId);
  return sale ? json(sale) : json(null, 404);
}
