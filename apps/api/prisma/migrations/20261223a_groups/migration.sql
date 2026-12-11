ALTER TABLE "assignments" ADD COLUMN IF NOT EXISTS "groupMode" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "groupId" TEXT;
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "submittedBy" TEXT;
CREATE TABLE IF NOT EXISTS "student_groups" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "sectionId" TEXT NOT NULL, "name" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "student_groups_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "student_groups_sectionId_name_key" ON "student_groups"("sectionId", "name");
CREATE INDEX IF NOT EXISTS "student_groups_orgId_sectionId_idx" ON "student_groups"("orgId", "sectionId");
CREATE TABLE IF NOT EXISTS "group_members" (
  "id" TEXT NOT NULL, "groupId" TEXT NOT NULL, "sectionId" TEXT NOT NULL, "studentId" TEXT NOT NULL,
  CONSTRAINT "group_members_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "group_members_groupId_studentId_key" ON "group_members"("groupId", "studentId");
CREATE UNIQUE INDEX IF NOT EXISTS "group_members_sectionId_studentId_key" ON "group_members"("sectionId", "studentId");
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "student_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;
