-- المستلم (recipientType, recipientId): user في LMS، وperson في SMS. نفس الأعمدة في المنتجين (اتفاق مع SMS).
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "recipientType" TEXT NOT NULL DEFAULT 'user';
DROP INDEX IF EXISTS "notifications_batchId_recipientId_key";
CREATE UNIQUE INDEX IF NOT EXISTS "notifications_batchId_recipientType_recipientId_key" ON "notifications"("batchId", "recipientType", "recipientId");

ALTER TABLE "notification_preferences" DROP CONSTRAINT IF EXISTS "notification_preferences_pkey";
ALTER TABLE "notification_preferences" RENAME COLUMN "userId" TO "recipientId";
ALTER TABLE "notification_preferences" ADD COLUMN IF NOT EXISTS "recipientType" TEXT NOT NULL DEFAULT 'user';
ALTER TABLE "notification_preferences" ADD PRIMARY KEY ("recipientType", "recipientId");
