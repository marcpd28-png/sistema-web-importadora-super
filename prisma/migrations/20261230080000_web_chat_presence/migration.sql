CREATE TABLE "WebChatPresence" (
  "conversationId" TEXT PRIMARY KEY REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "lastSeenAt" TIMESTAMPTZ(3) NOT NULL,
  "onlineSince" TIMESTAMPTZ(3),
  "onlineUntil" TIMESTAMPTZ(3),
  "tabs" JSONB NOT NULL
);
