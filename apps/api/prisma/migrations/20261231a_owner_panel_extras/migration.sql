ALTER TABLE "platform_admins" ADD COLUMN IF NOT EXISTS "sessionsValidAfter" TIMESTAMP(3);
CREATE TABLE IF NOT EXISTS "feedback" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "userId" TEXT NOT NULL, "kind" TEXT NOT NULL, "message" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'new', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "feedback_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "feedback_status_createdAt_idx" ON "feedback"("status", "createdAt");
CREATE TABLE IF NOT EXISTS "owner_messages" (
  "id" TEXT NOT NULL, "subject" TEXT NOT NULL, "body" TEXT NOT NULL, "orgIds" TEXT[], "recipients" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "owner_messages_pkey" PRIMARY KEY ("id")
);
