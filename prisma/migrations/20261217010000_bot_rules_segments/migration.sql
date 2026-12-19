-- CreateTable
CREATE TABLE "BotSegment" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "channel" TEXT NOT NULL DEFAULT 'all',
    "automatic" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BotSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotSegmentMember" (
    "segmentId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BotSegmentMember_pkey" PRIMARY KEY ("segmentId","channel","conversationId")
);

-- CreateTable
CREATE TABLE "BotReplyRule" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "text" TEXT NOT NULL,
    "productCode" TEXT,
    "segmentId" TEXT,
    "correctionId" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 50,
    "allowImage" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BotReplyRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BotSegment_name_key" ON "BotSegment"("name");

-- CreateIndex
CREATE INDEX "BotSegmentMember_channel_conversationId_idx" ON "BotSegmentMember"("channel", "conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "BotReplyRule_correctionId_key" ON "BotReplyRule"("correctionId");

-- CreateIndex
CREATE INDEX "BotReplyRule_enabled_channel_priority_idx" ON "BotReplyRule"("enabled", "channel", "priority");

-- AddForeignKey
ALTER TABLE "BotSegmentMember" ADD CONSTRAINT "BotSegmentMember_segmentId_fkey" FOREIGN KEY ("segmentId") REFERENCES "BotSegment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotReplyRule" ADD CONSTRAINT "BotReplyRule_segmentId_fkey" FOREIGN KEY ("segmentId") REFERENCES "BotSegment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
