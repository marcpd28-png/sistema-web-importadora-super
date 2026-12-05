-- externalMessageId is already protected by @unique, whose unique index also
-- serves lookups. Keeping this duplicate non-unique index only consumes cache
-- and disk (about 11 MB in the current production-like database).
DROP INDEX IF EXISTS "ChatMessage_externalMessageId_idx";
