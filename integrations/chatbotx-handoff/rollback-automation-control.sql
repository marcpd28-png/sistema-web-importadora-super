-- Use only with the bridge/worker rollback; retain revision metadata for audit.
BEGIN;
DROP TRIGGER IF EXISTS super_human_message_revision ON "Message";
DROP TRIGGER IF EXISTS super_automation_revision ON "Conversation";
DROP FUNCTION IF EXISTS super_human_message_revision();
DROP FUNCTION IF EXISTS super_automation_revision();
DROP FUNCTION IF EXISTS super_assign_if_unassigned(bigint,bigint,text);
COMMIT;
