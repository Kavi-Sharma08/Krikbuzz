/*
  Warnings:

  - Added the required column `updatedAt` to the `Commentary` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "Commentary" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "Commentary_status_nextAttemptAt_idx" ON "Commentary"("status", "nextAttemptAt");
