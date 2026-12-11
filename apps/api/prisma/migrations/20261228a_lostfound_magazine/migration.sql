ALTER TABLE "schools" ADD COLUMN IF NOT EXISTS "lostFoundPublic" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "schools" ADD COLUMN IF NOT EXISTS "lostFoundToken" TEXT;
ALTER TABLE "schools" ADD COLUMN IF NOT EXISTS "magazinePublic" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS "schools_lostFoundToken_key" ON "schools"("lostFoundToken");
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "magazineEditor" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "lostFoundHandler" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "lost_found_items" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "schoolId" TEXT NOT NULL, "title" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '', "foundPlace" TEXT, "foundDate" TIMESTAMP(3),
  "photoFileIds" TEXT[] DEFAULT ARRAY[]::TEXT[], "status" TEXT NOT NULL DEFAULT 'found',
  "createdById" TEXT, "createdByName" TEXT, "returnedAt" TIMESTAMP(3), "returnedToName" TEXT,
  "returnedToContact" TEXT, "returnedByName" TEXT, "returnedClaimId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "lost_found_items_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "lost_found_items_schoolId_status_createdAt_idx" ON "lost_found_items"("schoolId", "status", "createdAt");

CREATE TABLE IF NOT EXISTS "lost_found_claims" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "schoolId" TEXT NOT NULL, "itemId" TEXT NOT NULL, "userId" TEXT,
  "contactName" TEXT NOT NULL, "contact" TEXT, "message" TEXT NOT NULL DEFAULT '', "source" TEXT NOT NULL DEFAULT 'student',
  "status" TEXT NOT NULL DEFAULT 'new', "section" TEXT, "grade" TEXT, "classroom" TEXT, "lostAt" TEXT, "guardianName" TEXT,
  "handledByName" TEXT, "handledAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "lost_found_claims_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "lost_found_claims_schoolId_status_createdAt_idx" ON "lost_found_claims"("schoolId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "lost_found_claims_itemId_idx" ON "lost_found_claims"("itemId");
ALTER TABLE "lost_found_claims" ADD CONSTRAINT "lost_found_claims_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "lost_found_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "magazine_posts" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "schoolId" TEXT NOT NULL, "title" TEXT NOT NULL, "body" TEXT NOT NULL DEFAULT '',
  "kind" TEXT NOT NULL DEFAULT 'news', "customKind" TEXT, "mediaFileIds" TEXT[] DEFAULT ARRAY[]::TEXT[], "linkUrl" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft', "publishedAt" TIMESTAMP(3), "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "byline" TEXT, "accent" TEXT, "emoji" TEXT, "createdById" TEXT, "createdByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "magazine_posts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "magazine_posts_schoolId_status_publishedAt_idx" ON "magazine_posts"("schoolId", "status", "publishedAt");
