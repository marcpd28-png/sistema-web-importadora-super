-- Some installations still run Rocky alongside Astra. Fresh installations
-- have already removed this trigger and need no change.
DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public."Conversation"'::regclass
      AND tgname = 'rocky_conversation_control'
      AND tgfoid = to_regprocedure('public.rocky_conversation_control()')
  ) THEN
    CREATE OR REPLACE FUNCTION public.rocky_conversation_control()
    RETURNS trigger LANGUAGE plpgsql AS $control$
    BEGIN
      -- Astra uses these two states while waiting for a reply or for the customer.
      -- Preserve the application's explicit bot flag, including a manual pause.
      IF NEW."assignedUserId" IS NOT NULL OR (
        NEW.status <> 'AUTOMATICO' AND NOT (
          NEW.channel = 'WEB' AND starts_with(NEW.id, 'web_')
          AND NEW.status IN ('REQUIERE_ASESOR', 'ESPERANDO_CLIENTE')
        )
      ) THEN
        NEW."botEnabled" := false;
      END IF;

      IF ROW(NEW."botEnabled", NEW.status, NEW."assignedUserId") IS DISTINCT FROM
         ROW(OLD."botEnabled", OLD.status, OLD."assignedUserId") THEN
        NEW."automationRevision" := OLD."automationRevision" + 1;
        WITH cancelled AS (
          UPDATE "RockyOutboundJob" SET state = 'cancelled', reason = 'conversation_control_changed',
            "finishedAt" = CURRENT_TIMESTAMP
          WHERE "conversationId" = NEW.id AND state = 'queued' RETURNING "messageId"
        ) UPDATE "ChatMessage" SET status = 'cancelled' WHERE id IN (SELECT "messageId" FROM cancelled);
      END IF;
      RETURN NEW;
    END $control$;
  END IF;
END $migration$;
