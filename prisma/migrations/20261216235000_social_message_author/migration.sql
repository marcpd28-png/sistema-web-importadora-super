CREATE TABLE "SocialMessageAuthor" (
    "workspaceId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,

    CONSTRAINT "SocialMessageAuthor_pkey" PRIMARY KEY ("workspaceId", "channel", "conversationId", "messageId")
);
