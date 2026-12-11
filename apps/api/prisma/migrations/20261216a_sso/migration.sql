-- جداول جديدة بس (إضافية)
-- CreateTable
CREATE TABLE IF NOT EXISTS "sso_tickets" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "sso_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "sso_tickets_tokenHash_key" ON "sso_tickets"("tokenHash");

ALTER TABLE "product_links" ADD COLUMN IF NOT EXISTS "oidcIssuer" TEXT;
ALTER TABLE "product_links" ADD COLUMN IF NOT EXISTS "oidcClientId" TEXT;
ALTER TABLE "product_links" ADD COLUMN IF NOT EXISTS "oidcClientSecretEnc" TEXT;
