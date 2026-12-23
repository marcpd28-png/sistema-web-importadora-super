CREATE TABLE "AstraAdvisorStep" (
  "workspaceId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "askedAt" TIMESTAMP(3) NOT NULL,
  "topic" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "continued" BOOLEAN NOT NULL,
  PRIMARY KEY ("workspaceId","conversationId","messageId")
);
CREATE INDEX "AstraAdvisorStep_askedAt_idx" ON "AstraAdvisorStep"("askedAt");
