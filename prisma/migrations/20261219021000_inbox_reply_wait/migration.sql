BEGIN;

-- TikTok is shared. Index the existing inbox without joining the Messenger rotation.
INSERT INTO "SocialAdvisorQueueState" ("channel", "startedAt")
VALUES ('tiktok', '1970-01-01T00:00:00Z') ON CONFLICT DO NOTHING;

ALTER TABLE "Conversation" ADD COLUMN IF NOT EXISTS "replyPendingSince" TIMESTAMP(3);

-- The timestamp belongs to the conversation, independently of read receipts,
-- assignment and handoff. Use the history index in both directions so delayed
-- imports, changes to delivery status and deletions can repair the same turn.
CREATE FUNCTION inbox_reply_wait(chat_id TEXT, chat_channel "Channel")
RETURNS TIMESTAMP LANGUAGE sql STABLE AS $$
  WITH last_reply AS (
    SELECT "createdAt" FROM "ChatMessage"
    WHERE "conversationId" = chat_id AND direction = 'OUTBOUND'
      AND "senderType" IN ('AGENT', 'BOT')
      AND (status IN ('sent', 'delivered', 'read') OR (chat_channel = 'WEB' AND status IS NULL))
    ORDER BY "createdAt" DESC, id DESC LIMIT 1
  )
  SELECT i."createdAt" FROM "ChatMessage" i
  WHERE i."conversationId" = chat_id AND i.direction = 'INBOUND' AND i."senderType" = 'CUSTOMER'
    AND i.status IS DISTINCT FROM 'deleted'
    AND i."createdAt" >= COALESCE((SELECT "createdAt" FROM last_reply), '-infinity'::timestamp)
    -- A simultaneous customer message wins, except for the two halves of a
    -- single ShopAssistantLog turn, stored with the same timestamp by inboxMessages.
    AND NOT (chat_channel = 'WEB' AND i.id LIKE 'shop:%:0' AND EXISTS (
      SELECT 1 FROM "ChatMessage" b
      WHERE b.id = left(i.id, -1) || '1' AND b."conversationId" = chat_id
        AND b."createdAt" = i."createdAt" AND b.direction = 'OUTBOUND' AND b."senderType" = 'BOT'
        AND (b.status IS NULL OR b.status IN ('sent', 'delivered', 'read'))
    ))
  ORDER BY i."createdAt", i.id LIMIT 1
$$;

CREATE FUNCTION refresh_inbox_reply_wait() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  chat RECORD;
  since TIMESTAMP;
BEGIN
  FOR chat IN
    SELECT id, channel, "replyPendingSince" FROM "Conversation"
    WHERE id IN (OLD."conversationId", NEW."conversationId") AND channel IN ('WEB', 'WHATSAPP')
    ORDER BY id FOR NO KEY UPDATE
  LOOP
    since := inbox_reply_wait(chat.id, chat.channel);
    IF since IS DISTINCT FROM chat."replyPendingSince" THEN
      UPDATE "Conversation" SET "replyPendingSince" = since WHERE id = chat.id;
    END IF;
  END LOOP;
  RETURN NULL;
END
$$;

CREATE TRIGGER chat_message_reply_wait
AFTER INSERT OR DELETE OR UPDATE OF "conversationId", "createdAt", direction, "senderType", status
ON "ChatMessage" FOR EACH ROW EXECUTE FUNCTION refresh_inbox_reply_wait();

WITH waits AS MATERIALIZED (
  SELECT id, inbox_reply_wait(id, channel) AS since FROM "Conversation" WHERE channel IN ('WEB', 'WHATSAPP')
)
UPDATE "Conversation" c SET "replyPendingSince" = waits.since
FROM waits WHERE c.id = waits.id AND waits.since IS NOT NULL;

CREATE INDEX IF NOT EXISTS "Conversation_channel_replyPendingSince_id_idx" ON "Conversation" ("channel", "replyPendingSince", id);
COMMIT;
