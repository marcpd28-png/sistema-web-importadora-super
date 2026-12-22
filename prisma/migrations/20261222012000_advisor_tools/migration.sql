ALTER TABLE "AstraSale" ADD COLUMN "advisorAtOrder" TEXT;
ALTER TABLE "AstraProof" ADD COLUMN "detectedMethod" TEXT, ADD COLUMN "inspectedAt" TIMESTAMP(3);
CREATE TABLE "AdvisorTool" (
 "id" TEXT PRIMARY KEY,"ownerId" TEXT NOT NULL,"kind" TEXT NOT NULL,
 "label" TEXT NOT NULL,"body" TEXT NOT NULL,"channel" TEXT,
 "conversationId" TEXT,"dueAt" TIMESTAMP(3)
);
CREATE INDEX "AdvisorTool_ownerId_kind_dueAt_idx" ON "AdvisorTool"("ownerId","kind","dueAt");
