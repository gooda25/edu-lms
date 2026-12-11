-- جداول جديدة بس (إضافية)
-- CreateTable
CREATE TABLE IF NOT EXISTS "grade_scales" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "bands" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grade_scales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "section_grades" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "percent" DECIMAL(6,2) NOT NULL,
    "letter" TEXT NOT NULL,
    "points" DECIMAL(3,2) NOT NULL,
    "finalizedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finalizedBy" TEXT NOT NULL,

    CONSTRAINT "section_grades_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "section_grade_amendments" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "sectionGradeId" TEXT NOT NULL,
    "beforePercent" DECIMAL(6,2) NOT NULL,
    "beforeLetter" TEXT NOT NULL,
    "afterPercent" DECIMAL(6,2) NOT NULL,
    "afterLetter" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "amendedBy" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "section_grade_amendments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "office_hours" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "location" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "office_hours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "advisor_links" (
    "advisorId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "advisor_links_pkey" PRIMARY KEY ("advisorId","studentId")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "grade_scales_orgId_name_key" ON "grade_scales"("orgId", "name");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "section_grades_orgId_studentId_idx" ON "section_grades"("orgId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "section_grades_sectionId_studentId_key" ON "section_grades"("sectionId", "studentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "section_grade_amendments_sectionGradeId_idx" ON "section_grade_amendments"("sectionGradeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "office_hours_sectionId_idx" ON "office_hours"("sectionId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "advisor_links_studentId_idx" ON "advisor_links"("studentId");

-- AddForeignKey
ALTER TABLE "section_grades" ADD CONSTRAINT "section_grades_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "sections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "section_grade_amendments" ADD CONSTRAINT "section_grade_amendments_sectionGradeId_fkey" FOREIGN KEY ("sectionGradeId") REFERENCES "section_grades"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "office_hours" ADD CONSTRAINT "office_hours_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "sections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- أعمدة الإقفال على الشعبة
ALTER TABLE "sections" ADD COLUMN IF NOT EXISTS "gradesFinalizedAt" TIMESTAMP(3);
ALTER TABLE "sections" ADD COLUMN IF NOT EXISTS "gradesFinalizedBy" TEXT;
ALTER TABLE "sections" ADD COLUMN IF NOT EXISTS "gradeScaleId" TEXT;

-- سجل تعديل الدرجة النهائية لا يتعدّل ولا يتمسح (نفس قاعدة سجل التدقيق)
CREATE OR REPLACE FUNCTION section_grade_amendments_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'section_grade_amendments is append-only'; END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS section_grade_amendments_no_update ON "section_grade_amendments";
CREATE TRIGGER section_grade_amendments_no_update BEFORE UPDATE OR DELETE ON "section_grade_amendments" FOR EACH ROW EXECUTE FUNCTION section_grade_amendments_immutable();
