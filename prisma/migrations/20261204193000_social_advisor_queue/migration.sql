CREATE TABLE IF NOT EXISTS "SocialAdvisorQueueState" (
  "channel" TEXT PRIMARY KEY,
  "lastAdvisorId" TEXT,
  "lastSyncedAt" TIMESTAMPTZ,
  "startedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "SocialAdvisorQueue" (
  "channel" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "advisorId" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "name" TEXT NOT NULL,
  "preview" TEXT NOT NULL DEFAULT '',
  "botEnabled" BOOLEAN NOT NULL,
  "lastActivityAt" TIMESTAMPTZ NOT NULL,
  "assignedAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL,
  PRIMARY KEY ("channel", "conversationId")
);
CREATE INDEX IF NOT EXISTS "SocialAdvisorQueue_advisor_activity_idx"
  ON "SocialAdvisorQueue" ("channel", "advisorId", "lastActivityAt" DESC, "conversationId" DESC);
CREATE INDEX IF NOT EXISTS "SocialAdvisorQueue_activity_idx"
  ON "SocialAdvisorQueue" ("channel", "lastActivityAt" DESC, "conversationId" DESC);

INSERT INTO "SocialAdvisorQueueState" (channel) VALUES ('messenger') ON CONFLICT DO NOTHING;
