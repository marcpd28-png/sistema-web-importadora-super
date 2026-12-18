BEGIN;
-- Preserve segment IDs, memberships and reply rules. A retired channel stays
-- isolated, never silently broadening a legacy single-channel audience.
ALTER TABLE "BotSegment" RENAME COLUMN "channel" TO "channels";
ALTER TABLE "BotSegment" ALTER COLUMN "channels" DROP DEFAULT;
ALTER TABLE "BotSegment" ALTER COLUMN "channels" TYPE TEXT[] USING
  CASE WHEN "channels" = 'all' THEN ARRAY['whatsapp','web','messenger','tiktok']
       ELSE ARRAY["channels"] END;
ALTER TABLE "BotSegment" ALTER COLUMN "channels" SET DEFAULT ARRAY['whatsapp','web','messenger','tiktok'];
CREATE TABLE "BotSegmentRemoval" (
  "segmentId" TEXT NOT NULL REFERENCES "BotSegment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "channel" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "removedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("segmentId","channel","conversationId")
);
CREATE TABLE "BotSegmentCursor" (
  "channel" TEXT PRIMARY KEY,
  "since" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "BotSegmentCursor" ("channel") VALUES ('messenger'), ('tiktok');
COMMIT;
