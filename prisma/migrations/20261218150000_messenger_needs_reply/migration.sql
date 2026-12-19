-- Existing rows have no message direction until the next provider sync.
ALTER TABLE "SocialAdvisorQueue" ADD COLUMN "needsReply" BOOLEAN;
