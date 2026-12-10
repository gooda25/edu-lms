-- كود قصير للمؤسسة للدخول. الصفوف الموجودة بتاخد كود مشتق من المعرّف.
ALTER TABLE "Organization" ADD COLUMN IF NOT EXISTS "code" TEXT;
UPDATE "Organization" SET "code" = upper(substr(md5("id"), 1, 8)) WHERE "code" IS NULL;
ALTER TABLE "Organization" ALTER COLUMN "code" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "Organization_code_key" ON "Organization"("code");
