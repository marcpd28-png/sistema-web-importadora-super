import { proofFiles } from "./astra-collection";
import { Prisma, type PrismaClient } from "@prisma/client";
import { mockCharge, simulatedNumber } from "./order-scope";
import { managedAction } from "./managed-orders";

const pageSize = 20;

function limaMidnight(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < "0001-01-01") return null;
  const date = new Date(day + "T00:00:00-05:00");
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === day ? date : null;
}

export function historyRange(from = "", to = "") {
  const start = limaMidnight(from);
  const end = limaMidnight(to);
  if ((from && !start) || (to && !end)) return { error: "Ingresa fechas válidas." } as const;
  if (start && end && start > end) return { error: "La fecha inicial debe ser anterior o igual a la final." } as const;
  return { start, until: end && new Date(+end + 86400000) } as const;
}

type HistoryRow = {
  id: string;
  orderNumber: string | null;
  customerName: string;
  paymentMethod: string | null;
  status: "PENDING" | "PAID" | "SHIPPED" | "DELIVERED";
  reportedMethod: string | null;
  currencySymbol: string;
  total: Prisma.Decimal;
  eventAt: Date;
  estimated: boolean;
};

export async function salesHistory(db: PrismaClient, range: { start: Date | null; until: Date | null }, requested = 1) {
  // Checkout creates the order at charge time. For manual orders the review
  // records the actual payment date, which can be days after order creation.
  const payments = Prisma.sql`
    WITH payments AS (
      SELECT o.id, o."orderNumber", o."customerName", o."paymentMethod", o.status::text AS status,
        o."currencySymbol", o.total, s."reportedMethod",
        CASE WHEN o.status = 'PENDING' THEN m."createdAt"
          ELSE COALESCE(s."confirmedAt", r."createdAt", o."createdAt") END AS "eventAt",
        (s."confirmedAt" IS NULL AND r."createdAt" IS NULL AND o."culqiChargeId" IS NULL) AS estimated
      FROM "Order" o
      LEFT JOIN "AstraSale" s ON s."orderId" = o.id
      LEFT JOIN LATERAL (
        SELECT "createdAt" FROM "OrderReview"
        WHERE "orderId" = o.id AND action = 'PAYMENT_CONFIRMED' AND "nextStatus" = 'PAID'
        ORDER BY "createdAt" DESC LIMIT 1
      ) r ON s."orderId" IS NULL
      LEFT JOIN LATERAL (
        SELECT "createdAt" FROM "OrderReview"
        WHERE "orderId" = o.id AND action = ${managedAction}
        ORDER BY "createdAt" DESC LIMIT 1
      ) m ON o.status = 'PENDING'
      WHERE (
        (o.status IN ('PAID', 'SHIPPED', 'DELIVERED')
          AND (s."orderId" IS NULL OR (s."confirmedAt" IS NOT NULL AND s."settlementKey" IS NOT NULL)))
        OR (o.status = 'PENDING' AND o."currencySymbol" = 'PEN'
          AND s."orderId" IS NOT NULL AND m."createdAt" IS NOT NULL)
      )
        AND NOT o."isTest"
        AND NOT starts_with(COALESCE(o."orderNumber", ''), ${simulatedNumber})
        AND NOT starts_with(COALESCE(o."culqiChargeId", ''), ${mockCharge})
        AND COALESCE(o."adminNotes", '') NOT LIKE '%PRUEBA BC AUTORIZADA%'
    ), filtered AS (
      SELECT * FROM payments WHERE "eventAt" <= (now() AT TIME ZONE 'UTC')
        ${range.start ? Prisma.sql`AND "eventAt" >= ${range.start}` : Prisma.empty}
        ${range.until ? Prisma.sql`AND "eventAt" < ${range.until}` : Prisma.empty}
    )`;

  return db.$transaction(async tx => {
    const groups = await tx.$queryRaw<{ currencySymbol: string; pending: boolean; count: number; amount: Prisma.Decimal }[]>`
      ${payments} SELECT "currencySymbol", status = 'PENDING' AS pending, count(*)::int AS count, sum(total) AS amount
      FROM filtered GROUP BY "currencySymbol", pending ORDER BY "currencySymbol"`;
    const totals = groups.filter(group => !group.pending);
    const pending = groups.find(group => group.pending);
    const pendingCount = pending?.count ?? 0;
    const pendingAmount = pending?.amount ?? new Prisma.Decimal(0);
    const count = totals.reduce((n, t) => n + t.count, pendingCount);
    const pages = Math.max(1, Math.ceil(count / pageSize));
    const page = Math.min(pages, Math.max(1, requested));
    const rows = await tx.$queryRaw<HistoryRow[]>`
      ${payments} SELECT * FROM filtered ORDER BY "eventAt" DESC, id DESC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
    // Attachments never multiply the amount or consume extra rows in a page.
    const proofs = await tx.astraProof.findMany({
      where: { ...proofFiles, orderId: { in: rows.map(row => row.id) } },
      orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
      select: { orderId: true, id: true, channel: true, conversationId: true, messageId: true, attachmentId: true, kind: true },
    });
    return { totals, pendingCount, pendingAmount, count, pages, page, rows: rows.map(row => ({
      ...row, proofs: proofs.filter(proof => proof.orderId === row.id),
    })) };
  }, { isolationLevel: "RepeatableRead" });
}
