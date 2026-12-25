-- CreateEnum
CREATE TYPE "InningsSummaryStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- AlterTable
ALTER TABLE "Commentary" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- CreateTable
CREATE TABLE "InningsSummary" (
    "id" UUID NOT NULL,
    "matchId" UUID NOT NULL,
    "inningsId" UUID NOT NULL,
    "status" "InningsSummaryStatus" NOT NULL DEFAULT 'PENDING',
    "highlights" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "generatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InningsSummary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InningsSummary_inningsId_key" ON "InningsSummary"("inningsId");

-- CreateIndex
CREATE INDEX "InningsSummary_status_nextAttemptAt_idx" ON "InningsSummary"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "InningsSummary_matchId_idx" ON "InningsSummary"("matchId");

-- CreateIndex
CREATE UNIQUE INDEX "InningsSummary_inningsId_matchId_key" ON "InningsSummary"("inningsId", "matchId");

-- AddForeignKey
ALTER TABLE "InningsSummary" ADD CONSTRAINT "InningsSummary_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InningsSummary" ADD CONSTRAINT "InningsSummary_inningsId_matchId_fkey" FOREIGN KEY ("inningsId", "matchId") REFERENCES "Innings"("id", "matchId") ON DELETE CASCADE ON UPDATE CASCADE;
