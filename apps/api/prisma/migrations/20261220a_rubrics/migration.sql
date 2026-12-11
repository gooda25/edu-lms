-- رُبريك التصحيح والتعليق الصوتي (إضافي بس)
CREATE TABLE IF NOT EXISTS "rubrics" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "criteria" JSONB NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "rubrics_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "rubrics_assignmentId_key" ON "rubrics"("assignmentId");
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "rubricScores" JSONB;
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "feedbackAudioId" TEXT;
