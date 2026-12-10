-- ربط المؤسسة بمنتج تاني (sms أو maktbaty). بيتسجّل من لوحة المالك.
CREATE TABLE IF NOT EXISTS "product_links" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "schoolId" TEXT,
    "product" TEXT NOT NULL,
    "externalOrganizationId" TEXT NOT NULL,
    "externalSchoolId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "webhookUrl" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "product_links_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "product_links_organizationId_product_idx" ON "product_links"("organizationId", "product");
CREATE UNIQUE INDEX IF NOT EXISTS "product_links_organizationId_product_schoolId_key" ON "product_links"("organizationId", "product", "schoolId");
-- NULL في schoolId مش بيتقارن في unique عادي: ربط على مستوى المؤسسة يتكرر مرة واحدة بس لكل منتج
CREATE UNIQUE INDEX IF NOT EXISTS "product_links_org_product_nullschool_key" ON "product_links"("organizationId", "product") WHERE "schoolId" IS NULL;
ALTER TABLE "product_links" ADD CONSTRAINT "product_links_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
