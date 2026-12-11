-- أهداف التعلّم وربطها بالأسئلة والتكليفات
CREATE TABLE IF NOT EXISTS "learning_objectives" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "courseId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learning_objectives_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "learning_objectives_courseId_code_key" ON "learning_objectives"("courseId", "code");
CREATE INDEX IF NOT EXISTS "learning_objectives_orgId_courseId_idx" ON "learning_objectives"("orgId", "courseId");
ALTER TABLE "learning_objectives" ADD CONSTRAINT "learning_objectives_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "quiz_questions" ADD COLUMN IF NOT EXISTS "objectiveId" TEXT;
ALTER TABLE "assignments" ADD COLUMN IF NOT EXISTS "objectiveId" TEXT;

-- اختبارات آمنة: سحب عشوائي ووضع آمن ومخالفات
ALTER TABLE "quizzes" ADD COLUMN IF NOT EXISTS "drawCount" INTEGER;
ALTER TABLE "quizzes" ADD COLUMN IF NOT EXISTS "lockdown" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "quizzes" ADD COLUMN IF NOT EXISTS "autoSubmitAfter" INTEGER;
ALTER TABLE "quiz_attempts" ADD COLUMN IF NOT EXISTS "drawnIds" JSONB;
ALTER TABLE "quiz_attempts" ADD COLUMN IF NOT EXISTS "violations" JSONB NOT NULL DEFAULT '[]';
