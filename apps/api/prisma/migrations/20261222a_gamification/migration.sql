ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "gamification" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS "point_events" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "studentId" TEXT NOT NULL, "sectionId" TEXT,
  "kind" TEXT NOT NULL, "refId" TEXT NOT NULL, "points" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "point_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "point_events_studentId_kind_refId_key" ON "point_events"("studentId", "kind", "refId");
CREATE INDEX IF NOT EXISTS "point_events_orgId_studentId_idx" ON "point_events"("orgId", "studentId");
CREATE TABLE IF NOT EXISTS "badge_awards" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "studentId" TEXT NOT NULL, "code" TEXT NOT NULL,
  "awardedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "badge_awards_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "badge_awards_studentId_code_key" ON "badge_awards"("studentId", "code");
