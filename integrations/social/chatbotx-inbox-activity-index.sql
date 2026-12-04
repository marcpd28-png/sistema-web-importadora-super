-- Run against the ChatbotX database with autocommit enabled, not the shop DB.
-- Match the provider's ORDER BY, including its explicit NULL expression.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Conversation_inbox_activity_order_idx"
ON "Conversation" ("workspaceId", ("lastActivityAt" IS NULL), "lastActivityAt" DESC, id DESC)
WHERE "archivedAt" IS NULL;
