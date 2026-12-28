import { PrismaClient } from "@prisma/client";

// Count conversations by the first word of the stored display name.
// Return aggregate counts only. The argument is bound as a SQL parameter.
const name = process.argv[2]?.trim().toLowerCase();
if (!name) throw new Error("Indica el primer nombre.");
const db = new PrismaClient({ log: [] });
try {
  const [counts] = await db.$queryRaw`
    WITH contacts AS (
      SELECT c."webInboxPhone" IS NOT NULL AS active,
        regexp_replace(coalesce(p.phone, ''), '[ ()-]', '', 'g') AS raw
      FROM "Conversation" c JOIN "ChatContact" p ON p.id = c."contactId"
      WHERE c.channel = 'WEB' AND p.channel = 'WEB'
        AND p."externalId" LIKE 'store-chat:%'
        AND split_part(lower(regexp_replace(trim(p.name), '[[:space:]]+', ' ', 'g')), ' ', 1) = ${name}
    ), numbers AS (
      SELECT active, CASE
        WHEN raw ~ '^9[0-9]{8}$' THEN '+51' || raw
        WHEN raw ~ '^519[0-9]{8}$' THEN '+' || raw
        WHEN raw ~ '^[+]519[0-9]{8}$|^[+](?!51)[1-9][0-9]{7,14}$' THEN raw
      END phone FROM contacts
    )
    SELECT count(*)::int AS total, count(*) FILTER (WHERE active)::int AS active,
      count(*) FILTER (WHERE NOT active)::int AS archived,
      count(DISTINCT phone)::int AS distinct_phones, count(*) FILTER (WHERE phone IS NULL)::int AS unknown_phone,
      (count(phone) - count(DISTINCT phone))::int AS extra_for_same_phone,
      (SELECT count(*)::int FROM (SELECT phone FROM numbers WHERE phone IS NOT NULL
        GROUP BY phone HAVING count(*) > 1) repeated) AS repeated_phones
    FROM numbers`;
  console.log("Web inbox name counts", JSON.stringify(counts));
} finally {
  await db.$disconnect();
}
