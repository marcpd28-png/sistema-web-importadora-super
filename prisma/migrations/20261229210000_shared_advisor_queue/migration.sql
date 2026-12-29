BEGIN;
-- Align both social channels with the user who explicitly controls the chat.
UPDATE "SocialAdvisorQueue" q
SET "advisorId" = t."ownerId", "assignedAt" = COALESCE(q."assignedAt", now())
FROM "AdvisorTool" t JOIN "User" u ON u.id = t."ownerId"
WHERE q.channel IN ('messenger','tiktok')
  AND t.id = 'desk-owner:' || q.channel || ':' || q."conversationId"
  AND t.kind = 'desk-owner' AND q."advisorId" IS DISTINCT FROM t."ownerId";

-- Free untouched rotation slots only. Preserve manual sessions, human replies,
-- handoffs, sales and quotes. Never clear unread counts or waiting times.
UPDATE "SocialAdvisorQueue" q SET "advisorId" = NULL, "assignedAt" = NULL
WHERE q.channel = 'messenger' AND q."advisorId" IS NOT NULL AND q."botEnabled"
  AND NOT EXISTS (SELECT FROM "AdvisorTool" t WHERE t.id='desk-owner:messenger:' || q."conversationId")
  AND NOT EXISTS (SELECT FROM "SocialMessageAuthor" a WHERE a.channel='messenger' AND a."conversationId"=q."conversationId")
  AND NOT EXISTS (SELECT FROM "AstraHandoff" h WHERE h.channel='MESSENGER' AND h."conversationId"=q."conversationId" AND h."closedAt" IS NULL)
  AND NOT EXISTS (SELECT FROM "AstraSale" s WHERE s.channel='MESSENGER' AND s."conversationId"=q."conversationId")
  AND NOT EXISTS (SELECT FROM "Quote" d WHERE split_part(d.id,'-',2)=left(encode(sha256(convert_to('MESSENGER:' || q."conversationId",'UTF8')),'hex'),32)
    AND d.id LIKE 'desk-%' AND d.status IN ('PENDING','IN_REVIEW','ERP_REGISTERED'));
COMMIT;
