CREATE TABLE IF NOT EXISTS "live_sessions" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "sectionId" TEXT NOT NULL, "title" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL, "endsAt" TIMESTAMP(3) NOT NULL, "joinUrl" TEXT NOT NULL, "recordingUrl" TEXT,
  "status" TEXT NOT NULL DEFAULT 'scheduled', "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "live_sessions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "live_sessions_sectionId_startsAt_idx" ON "live_sessions"("sectionId", "startsAt");
CREATE TABLE IF NOT EXISTS "live_attendance" (
  "id" TEXT NOT NULL, "sessionId" TEXT NOT NULL, "studentId" TEXT NOT NULL,
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "live_attendance_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "live_attendance_sessionId_studentId_key" ON "live_attendance"("sessionId", "studentId");
ALTER TABLE "live_attendance" ADD CONSTRAINT "live_attendance_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "live_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
