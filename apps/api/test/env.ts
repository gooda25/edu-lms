import { beforeEach } from "vitest";
import { prisma } from "../src/core/db";

// تنظيف كامل قبل كل اختبار (TRUNCATE مش بيعدّي على trigger الصف)
beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    `TRUNCATE "AuditLog","FileObject","UserRole","RefreshToken","PasswordReset","User","Role","License","School","Organization","PlatformSetting","PlatformAdmin","ServiceToken","OwnerCommand","AcademicYear","Term","Unit","Course","Section","SectionStaff","Enrollment","StudentProfile","GuardianLink","Consent","ImportBatch" CASCADE`,
  );
});
