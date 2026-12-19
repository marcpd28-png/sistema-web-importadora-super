-- Some installations also retired WhatsApp with CHECK constraints. The
-- earlier restore migration removed the triggers but left these checks active.
BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE "ChatContact" DROP CONSTRAINT IF EXISTS "ChatContact_whatsapp_retired";
ALTER TABLE "Conversation" DROP CONSTRAINT IF EXISTS "Conversation_whatsapp_retired";
COMMIT;
