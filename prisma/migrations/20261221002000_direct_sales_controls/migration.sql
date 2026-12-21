BEGIN;
-- Only the dedicated checkout worker may process WhatsApp sales. The
-- general AstraDispatch allowlist remains WEB and MESSENGER.
ALTER TABLE "AstraDeliveryChannel"
  DROP CONSTRAINT IF EXISTS "AstraDeliveryChannel_channel_check",
  ADD CONSTRAINT "AstraDeliveryChannel_channel_check"
    CHECK ("channel" IN ('WEB','MESSENGER','MESSENGER_VENTAS','WHATSAPP_VENTAS'));
COMMIT;
