BEGIN;
-- Permit a separate WhatsApp delivery switch without enabling any channel.
ALTER TABLE "AstraDeliveryChannel"
  DROP CONSTRAINT "AstraDeliveryChannel_channel_check",
  ADD CONSTRAINT "AstraDeliveryChannel_channel_check"
    CHECK ("channel" IN ('WEB','MESSENGER','WHATSAPP','MESSENGER_VENTAS','WHATSAPP_VENTAS'));
ALTER TABLE "AstraDispatch"
  DROP CONSTRAINT "AstraDispatch_channel_check",
  ADD CONSTRAINT "AstraDispatch_channel_check"
    CHECK ("channel" IN ('WEB','MESSENGER','WHATSAPP'));
COMMIT;
