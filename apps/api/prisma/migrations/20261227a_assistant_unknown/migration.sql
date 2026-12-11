CREATE TABLE IF NOT EXISTS "assistant_unknown_questions" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "question" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "assistant_unknown_questions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "assistant_unknown_questions_orgId_createdAt_idx" ON "assistant_unknown_questions"("orgId", "createdAt");
