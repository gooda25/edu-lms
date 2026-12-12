CREATE TABLE IF NOT EXISTS "platform_secrets" (
  "name" TEXT NOT NULL, "valueEnc" TEXT NOT NULL, "last4" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "platform_secrets_pkey" PRIMARY KEY ("name")
);
