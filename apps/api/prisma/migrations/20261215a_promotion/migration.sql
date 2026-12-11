-- جداول جديدة بس (إضافية)
-- CreateTable
CREATE TABLE IF NOT EXISTS "student_promotions" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "yearId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "fromUnitId" TEXT,
    "toUnitId" TEXT,
    "outcome" TEXT NOT NULL,
    "failedSubjects" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'manual',
    "runBy" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_promotions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "student_promotions_orgId_yearId_outcome_idx" ON "student_promotions"("orgId", "yearId", "outcome");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "student_promotions_orgId_yearId_studentId_key" ON "student_promotions"("orgId", "yearId", "studentId");

ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "promotionPolicy" JSONB;
