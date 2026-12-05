-- Polling inbox queries always sort by the newest conversation after applying
-- channel, owner and/or state filters. These composite indexes avoid a sort
-- over the whole conversation table as the team and history grow.
CREATE INDEX "Conversation_channel_assignedUserId_lastMessageAt_idx"
  ON "Conversation"("channel", "assignedUserId", "lastMessageAt" DESC);

CREATE INDEX "Conversation_assignedUserId_status_lastMessageAt_idx"
  ON "Conversation"("assignedUserId", "status", "lastMessageAt" DESC);

CREATE INDEX "Conversation_channel_status_lastMessageAt_idx"
  ON "Conversation"("channel", "status", "lastMessageAt" DESC);
