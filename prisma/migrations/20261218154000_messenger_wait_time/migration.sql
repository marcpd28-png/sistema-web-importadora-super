ALTER TABLE "SocialAdvisorQueue"
  ADD COLUMN "pendingSince" TIMESTAMPTZ,
  ADD COLUMN "waitNeedsSync" BOOLEAN NOT NULL DEFAULT false;

-- The queue worker checks the first unanswered message of existing chats.
UPDATE "SocialAdvisorQueue" SET "waitNeedsSync" = true
WHERE "channel" = 'messenger' AND "needsReply" IS TRUE;
