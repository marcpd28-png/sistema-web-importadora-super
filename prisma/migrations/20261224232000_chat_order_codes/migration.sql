CREATE TABLE "ChatOrderCode" (
    "serial" SERIAL NOT NULL,
    "source" VARCHAR(140) NOT NULL,
    CONSTRAINT "ChatOrderCode_pkey" PRIMARY KEY ("serial")
);

CREATE UNIQUE INDEX "ChatOrderCode_source_key" ON "ChatOrderCode"("source");
