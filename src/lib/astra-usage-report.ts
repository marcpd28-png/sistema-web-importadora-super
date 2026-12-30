import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

export function periodStart(days:number,now:Date) {
  const lima = new Date(+now-5*3600000);
  return new Date(Date.UTC(lima.getUTCFullYear(),lima.getUTCMonth(),lima.getUTCDate()-days+1,5));
}

type Metrics = {channel:string; conversationId:string|null; last:Date; chats:number; turns:number;
  calls:number; pending:number; cost:number; paid:number; assisted:number; tokens:number};
type Model = {model:string; calls:number; cost:number; tokens:number; cached:number; searches:number; pending:number};
export const per = (cost:number, count:number) => count ? cost / count : null;

type UsageLine = {
  id:string; createdAt:Date; channel:string; conversationId:string|null; operation:string; model:string;
  turnKey:string|null; inputTokens:number; cachedTokens:number; outputTokens:number; searches:number;
  cost:number|null; durationMs:number|null; httpStatus:number|null; turnCalls:number|null;
};

export async function usageLines(days:number, channel:string, chat:string, page:number, now=new Date()) {
  const start=periodStart(days,now);
  const matches=Prisma.sql`u."createdAt" BETWEEN ${start} AND ${now} AND u.operation<>'turn'
    ${channel ? Prisma.sql`AND u.channel=${channel}` : Prisma.empty}
    ${chat ? Prisma.sql`AND u."conversationId"=${chat}` : Prisma.empty}`;
  const [totals,rows]=await prisma.$transaction([
    prisma.$queryRaw<{calls:number;cost:number;pending:number}[]>`SELECT count(*)::int AS calls,
      coalesce(sum("nanoUsd"),0)::float8/1e9::float8 AS cost,
      count(*) FILTER(WHERE "nanoUsd" IS NULL)::int AS pending FROM "AstraUsage" u WHERE ${matches}`,
    prisma.$queryRaw<UsageLine[]>`WITH batch AS (
        SELECT * FROM "AstraUsage" u WHERE ${matches}
        ORDER BY "createdAt" DESC,id DESC LIMIT 40 OFFSET ${(page-1)*40}
      )
      SELECT b.id,b."createdAt",b.channel,b."conversationId",b.operation,b.model,b."turnKey",
        b."inputTokens",b."cachedTokens",b."outputTokens",b.searches,b."durationMs",b."httpStatus",
        b."nanoUsd"::float8/1e9::float8 AS cost,
        CASE WHEN b."turnKey" IS NOT NULL THEN
          (SELECT count(*)::int FROM "AstraUsage" u WHERE u."turnKey"=b."turnKey" AND ${matches})
        END AS "turnCalls"
      FROM batch b ORDER BY b."createdAt" DESC,b.id DESC`
  ],{isolationLevel:"RepeatableRead"});
  return {...totals[0], rows};
}

export async function usageReport(days:number,channel:string,page:number,now=new Date()) {
  const start=periodStart(days,now);
  const filter=Prisma.sql`u."createdAt" BETWEEN ${start} AND ${now}
    AND (${channel}='' OR u.channel=${channel})`;
  const [stats,models,first]=await prisma.$transaction([
    prisma.$queryRaw<Metrics[]>`WITH chats AS (
      SELECT u.channel,u."conversationId", max(u."createdAt") AS last,
        count(*) FILTER(WHERE u.operation='turn') AS turns,
        count(*) FILTER(WHERE u.operation<>'turn') AS calls,
        count(*) FILTER(WHERE u."nanoUsd" IS NULL) AS pending,
        coalesce(sum(u."nanoUsd"),0) AS cost, sum(u."inputTokens"+u."outputTokens") AS tokens
      FROM "AstraUsage" u WHERE ${filter} AND u."conversationId" IS NOT NULL
      GROUP BY u.channel,u."conversationId"
    ), sales AS (
      SELECT a.channel,a."conversationId",
        count(*) FILTER (WHERE a.attribution='ASTRA_REVIEWED' OR
          (a.attribution='ASTRA_ONLY' AND a."paymentSource"='BANK' AND NOT a."hadAgent")) AS paid,
        count(*) FILTER (WHERE a.attribution='ASSISTED') AS assisted
      FROM "AstraSale" a JOIN "Order" o ON o.id=a."orderId"
      WHERE a."confirmedAt" BETWEEN ${start} AND ${now} AND a."settlementKey" IS NOT NULL
        AND o.status IN ('PAID','SHIPPED','DELIVERED') AND NOT o."isTest" AND o."currencySymbol"='PEN'
        AND NOT starts_with(coalesce(o."orderNumber",''),'ORD-SIM-')
        AND NOT starts_with(coalesce(o."culqiChargeId",''),'sim_')
      GROUP BY a.channel,a."conversationId"
    ), grouped AS (
      SELECT c.channel,c."conversationId",max(c.last) AS last,count(*)::int AS chats,
        sum(c.turns)::int AS turns,sum(c.calls)::int AS calls,sum(c.pending)::int AS pending,
        sum(c.cost)::float8/1e9::float8 AS cost,sum(c.tokens)::float8 AS tokens,
        coalesce(sum(s.paid),0)::int AS paid,coalesce(sum(s.assisted),0)::int AS assisted
      FROM chats c LEFT JOIN sales s USING(channel,"conversationId")
      GROUP BY GROUPING SETS ((c.channel,c."conversationId"),(c.channel))
    )
    SELECT * FROM grouped WHERE "conversationId" IS NULL
    UNION ALL
    (SELECT * FROM grouped WHERE "conversationId" IS NOT NULL
      ORDER BY cost DESC,last DESC,channel,"conversationId" LIMIT 30 OFFSET ${(page-1)*30})
    ORDER BY cost DESC,last DESC,channel,"conversationId"`,
    prisma.$queryRaw<Model[]>`SELECT model,count(*)::int AS calls,
      coalesce(sum("nanoUsd"),0)::float8/1e9::float8 AS cost,
      sum("inputTokens"+"outputTokens")::float8 AS tokens,sum("cachedTokens")::float8 AS cached,
      sum(searches)::int AS searches,count(*) FILTER(WHERE "nanoUsd" IS NULL)::int AS pending
      FROM "AstraUsage" u WHERE ${filter} AND operation<>'turn'
      GROUP BY model ORDER BY cost DESC`,
    prisma.$queryRaw<{since:Date|null; indexCost:number}[]>`SELECT
      (SELECT min("createdAt") FROM "AstraUsage" WHERE operation='turn') AS since,
      coalesce(sum("nanoUsd"),0)::float8/1e9::float8 AS "indexCost"
      FROM "AstraUsage" u WHERE ${filter} AND operation='index'`
  ],{isolationLevel:"RepeatableRead"});
  const channels=stats.filter(s=>s.conversationId===null);
  const sum=(field:"cost"|"chats"|"paid"|"assisted"|"pending")=>channels.reduce((n,s)=>n+s[field],0);
  return {channels,details:stats.filter(s=>s.conversationId!==null),models,...first[0],
    cost:sum("cost"),paid:sum("paid"),assisted:sum("assisted"),chats:sum("chats"),
    pending:models.reduce((n,s)=>n+s.pending,0),start};
}
