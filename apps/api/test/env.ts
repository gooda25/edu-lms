import { beforeEach } from "vitest";
import { prisma } from "../src/core/db";

// تنظيف كامل قبل كل اختبار (TRUNCATE مش بيعدّي على trigger الصف)
beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    `TRUNCATE "audit_logs","file_objects","user_roles","refresh_tokens","password_resets","users","roles","licenses","schools","organizations","platform_settings","automation_runs","learning_objectives","owner_messages","feedback","plans","platform_secrets","ai_usage","assistant_unknown_questions","lost_found_claims","lost_found_items","magazine_posts","live_sessions","live_attendance","student_groups","group_members","point_events","badge_awards","rubrics","access_holds","sso_tickets","student_promotions","integration_inbox","integration_outbox","attendance_records","integration_migrations","grade_scales","section_grades","section_grade_amendments","office_hours","advisor_links","platform_admins","service_tokens","owner_commands","academic_years","terms","units","courses","sections","section_staff","enrollments","student_profiles","guardian_links","consents","import_batches","product_links","notification_batches","notifications","notification_deliveries","notification_delivery_events","notification_preferences","push_devices","course_modules","lessons","lesson_progress","uploads","assignments","submissions","quizzes","quiz_questions","quiz_attempts","grade_categories","manual_grade_items","manual_grades","announcements","message_threads","thread_participants","messages" CASCADE`,
  );
});
