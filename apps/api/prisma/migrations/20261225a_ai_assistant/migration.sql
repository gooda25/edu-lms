ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "aiAssistant" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS "ai_usage" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "userId" TEXT NOT NULL, "day" TEXT NOT NULL, "count" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "ai_usage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ai_usage_userId_day_key" ON "ai_usage"("userId", "day");
