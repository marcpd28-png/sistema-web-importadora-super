CREATE TABLE "AstraDraft" (
    "channel" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "text" TEXT,
    CONSTRAINT "AstraDraft_pkey" PRIMARY KEY ("channel","conversationId","messageId")
);
CREATE INDEX "AstraDraft_state_dueAt_idx" ON "AstraDraft" ("state","dueAt");
CREATE INDEX "AstraDraft_receivedAt_idx" ON "AstraDraft" ("receivedAt");
CREATE TABLE "AstraDraftCursor" (
    "channel" TEXT NOT NULL PRIMARY KEY,
    "since" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "AstraDraftCursor" ("channel") VALUES ('store'), ('messenger');

-- Existing conversations stay assigned. Unassigned new turns go to human attention.
UPDATE "Conversation" SET "botEnabled" = false, "status" = CASE
    WHEN "assignedUserId" IS NOT NULL THEN 'ATENDIENDO'::"ConversationState"
    WHEN "channel" = 'WEB' AND "status" = 'AUTOMATICO' AND EXISTS (
        SELECT 1 FROM "ChatMessage" m WHERE m."conversationId" = "Conversation".id AND m.direction = 'OUTBOUND'
        AND m."createdAt" >= "Conversation"."lastMessageAt"
    ) THEN 'ESPERANDO_CLIENTE'::"ConversationState"
    WHEN "status" = 'AUTOMATICO' THEN 'REQUIERE_ASESOR'::"ConversationState"
    ELSE "status" END
WHERE "channel" IN ('WEB', 'WHATSAPP') AND ("botEnabled" OR "status"='AUTOMATICO');
