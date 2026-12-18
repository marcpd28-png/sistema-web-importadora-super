-- Existing browsers opted into call notifications only.
ALTER TABLE "WebCallSubscription"
  ADD COLUMN "calls" BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN "messages" BOOLEAN NOT NULL DEFAULT FALSE;
