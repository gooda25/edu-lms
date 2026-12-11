-- جداول جديدة بس (إضافية)
-- CreateTable
CREATE TABLE IF NOT EXISTS "automation_runs" (
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_runs_pkey" PRIMARY KEY ("key")
);
