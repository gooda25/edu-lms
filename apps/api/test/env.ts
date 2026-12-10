import { beforeEach } from "vitest";
import { prisma } from "../src/core/db";

// تنظيف كامل قبل كل اختبار (TRUNCATE مش بيعدّي على trigger الصف)
beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    `TRUNCATE "audit_logs","file_objects","user_roles","refresh_tokens","password_resets","users","roles","licenses","schools","organizations","platform_settings","platform_admins","service_tokens","owner_commands","academic_years","terms","units","courses","sections","section_staff","enrollments","student_profiles","guardian_links","consents","import_batches","product_links","notification_batches","notifications","notification_deliveries","notification_delivery_events","notification_preferences","push_devices","course_modules","lessons","lesson_progress","uploads","assignments","submissions" CASCADE`,
  );
});
