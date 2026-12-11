-- جداول جديدة بس (إضافية)
-- CreateTable
CREATE TABLE IF NOT EXISTS "integration_inbox" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'received',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMP(3),

    CONSTRAINT "integration_inbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "integration_outbox" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "claimedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "integration_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "attendance_records" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "classExternalId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "integration_migrations" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'committed',
    "matched" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revertedAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,

    CONSTRAINT "integration_migrations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "integration_inbox_orgId_status_idx" ON "integration_inbox"("orgId", "status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "integration_inbox_linkId_eventId_key" ON "integration_inbox"("linkId", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "integration_outbox_eventId_key" ON "integration_outbox"("eventId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "integration_outbox_status_nextAttemptAt_idx" ON "integration_outbox"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "integration_outbox_orgId_status_idx" ON "integration_outbox"("orgId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "attendance_records_orgId_studentId_date_idx" ON "attendance_records"("orgId", "studentId", "date");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_records_classExternalId_studentId_date_key" ON "attendance_records"("classExternalId", "studentId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "integration_migrations_orgId_linkId_idx" ON "integration_migrations"("orgId", "linkId");

-- أعمدة إضافية على جداول موجودة
ALTER TABLE "product_links" ADD COLUMN IF NOT EXISTS "externalLinkId" TEXT;
ALTER TABLE "product_links" ADD COLUMN IF NOT EXISTS "signingKeyEnc" TEXT;
ALTER TABLE "product_links" ADD COLUMN IF NOT EXISTS "mode" TEXT NOT NULL DEFAULT 'live';
ALTER TABLE "academic_years" ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'local';
ALTER TABLE "academic_years" ADD COLUMN IF NOT EXISTS "externalId" TEXT;
ALTER TABLE "terms" ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'local';
ALTER TABLE "terms" ADD COLUMN IF NOT EXISTS "externalId" TEXT;
ALTER TABLE "units" ADD COLUMN IF NOT EXISTS "gradeLevel" INTEGER;
CREATE INDEX IF NOT EXISTS "academic_years_orgId_externalId_idx" ON "academic_years"("orgId", "externalId");
CREATE INDEX IF NOT EXISTS "terms_orgId_externalId_idx" ON "terms"("orgId", "externalId");
CREATE INDEX IF NOT EXISTS "units_orgId_externalId_idx" ON "units"("orgId", "externalId");
