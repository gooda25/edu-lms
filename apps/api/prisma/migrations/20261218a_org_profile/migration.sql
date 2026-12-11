-- ملف المؤسسة الموحد (إضافي بس)
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "nameEn" TEXT;
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'EGP';
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "locale" TEXT NOT NULL DEFAULT 'ar';
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "dataRegion" TEXT NOT NULL DEFAULT 'eg';
