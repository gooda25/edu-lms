-- جداول جديدة بس (إضافية)
-- CreateTable
CREATE TABLE IF NOT EXISTS "access_holds" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "holdId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "since" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "access_holds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "access_holds_orgId_studentId_status_idx" ON "access_holds"("orgId", "studentId", "status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "access_holds_orgId_holdId_key" ON "access_holds"("orgId", "holdId");

ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "honorAccessHolds" BOOLEAN NOT NULL DEFAULT false;
