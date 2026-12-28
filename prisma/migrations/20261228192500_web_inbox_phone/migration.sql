BEGIN;
ALTER TABLE "Conversation" ADD COLUMN "webInboxPhone" VARCHAR(16);

-- Older forms generated a fake customer turn. Hide only verified form events,
-- preserving real customer messages even when the user typed identical text.
WITH hidden AS (
  UPDATE "ChatMessage" m SET status = 'deleted'
  FROM "ShopAssistantLog" f
  WHERE f.intent = 'web-contact' AND m.id = 'shop:' || f.id || ':0'
    AND m.direction = 'INBOUND' AND m."senderType" = 'CUSTOMER'
    AND m.content = 'Compartí mis datos de contacto.' AND m.status IS DISTINCT FROM 'deleted'
  RETURNING m."conversationId", m.id
)
UPDATE "Conversation" c SET "unreadCount" = 0
WHERE c.channel = 'WEB' AND c."unreadCount" > 0
  AND EXISTS (SELECT 1 FROM hidden WHERE "conversationId" = c.id)
  AND NOT EXISTS (
    SELECT 1 FROM "ChatMessage" m WHERE m."conversationId" = c.id
      AND m.direction = 'INBOUND' AND m."senderType" = 'CUSTOMER'
      AND m.status IS DISTINCT FROM 'deleted' AND NOT EXISTS (SELECT 1 FROM hidden WHERE hidden.id = m.id)
  );

-- Keep every message and original contact. Prefer an existing verified link,
-- then an outstanding request and the most recent interaction for that number.
WITH eligible AS (
  SELECT c.id, p.phone,
    row_number() OVER (
      PARTITION BY p.phone
      ORDER BY (b."verifiedAt" >= now() - interval '90 days') DESC NULLS LAST,
               (c."replyPendingSince" IS NOT NULL) DESC, c."lastMessageAt" DESC, c.id
    ) AS priority
  FROM "Conversation" c
  JOIN "ChatContact" p ON p.id = c."contactId"
  LEFT JOIN "WebHistoryBinding" b ON b."conversationId" = c.id
  WHERE c.channel = 'WEB' AND p.channel = 'WEB'
    AND starts_with(c.id, 'web_') AND starts_with(p."externalId", 'store-chat:')
    AND p.phone ~ '^\+(519[0-9]{8}|(?!51)[1-9][0-9]{7,14})$'
    AND length(trim(split_part(p.name, ' · WEB-', 1))) >= 2
    AND split_part(p.name, ' · WEB-', 1) ~ '[[:alpha:]ÁÉÍÓÚÜÑáéíóúüñ]'
    AND trim(split_part(p.name, ' · WEB-', 1)) !~* '^(chat( *web)?|web|visitante( web)?|sin nombre|web-[0-9a-f]{10}|visitante web-[0-9a-f]{10})$'
)
UPDATE "Conversation" c SET "webInboxPhone" = e.phone
FROM eligible e WHERE e.id = c.id AND e.priority = 1;

CREATE UNIQUE INDEX "Conversation_webInboxPhone_key" ON "Conversation"("webInboxPhone");
COMMIT;
