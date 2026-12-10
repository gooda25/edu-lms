import { prisma } from "../core/db";
import { planImport } from "./imports";
import { parseCsv } from "../core/tabular";

// بيانات تجريبية بتتبني بنفس محرك الاستيراد (يعني بتثبت إن الاستيراد شغال). الإيميلات @demo.invalid
export async function seedDemo(orgId: string, schoolId: string, locale: "ar" | "en" = "ar") {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
  const ctx = { orgId, schoolId, country: org.country, institutionType: org.institutionType, locale, createdBy: "demo", createMissingUnits: true };
  const run = async (kind: "teachers" | "students" | "sections" | "enrollments", csv: string) => {
    const plan = await planImport(kind, parseCsv(Buffer.from(csv)), ctx);
    if (plan.errors.length) throw new Error(`demo ${kind}: ${JSON.stringify(plan.errors[0])}`);
    return plan.apply();
  };
  const year = await prisma.academicYear.upsert({ where: { orgId_name: { orgId, name: "تجريبي" } }, update: {}, create: { orgId, name: "تجريبي", startsOn: new Date("2026-09-01"), endsOn: new Date("2027-06-30"), isCurrent: false } });
  await prisma.term.upsert({ where: { yearId_name: { yearId: year.id, name: "الترم التجريبي" } }, update: {}, create: { orgId, yearId: year.id, name: "الترم التجريبي", startsOn: new Date("2026-09-15"), endsOn: new Date("2027-01-20") } });
  const teachers = await run("teachers", "name,email\nمعلم تجريبي 1,teacher1@demo.invalid\nمعلم تجريبي 2,teacher2@demo.invalid\n");
  const rows = Array.from({ length: 20 }, (_, i) => `D${i + 1},طالب تجريبي ${i + 1},الصف ${(i % 2) + 1} التجريبي,ولي أمر ${(i % 12) + 1},guardian${(i % 12) + 1}@demo.invalid`);
  const students = await run("students", "studentNo,name,unit,guardian1Name,guardian1Email\n" + rows.join("\n"));
  await run("sections", "courseCode,courseName,term,sectionName,staff\nDEMO1,مادة تجريبية 1,الترم التجريبي,1/A,teacher1@demo.invalid\nDEMO2,مادة تجريبية 2,الترم التجريبي,2/A,teacher2@demo.invalid");
  await run("enrollments", "studentNo,courseCode,term,sectionName\n" + Array.from({ length: 20 }, (_, i) => `D${i + 1},DEMO${(i % 2) + 1},الترم التجريبي,${(i % 2) + 1}/A`).join("\n"));
  return { teachers: teachers.created.teachers, students: students.created.students, credentials: [...teachers.credentials, ...students.credentials] };
}

// المسح بيشتغل على مؤسسات isDemo بس، ومبيلمسش حسابات الإدارة (staff)
export async function purgeDemo(orgId: string) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
  if (!org.isDemo) throw new Error("not a demo organization");
  return prisma.$transaction(async (tx) => {
    const users = await tx.user.deleteMany({ where: { orgId, kind: { in: ["student", "guardian", "teacher"] } } });
    await tx.course.deleteMany({ where: { orgId } }); // الشعب والتسجيلات بتتمسح معاه (cascade)
    await tx.unit.deleteMany({ where: { orgId } });
    await tx.consent.deleteMany({ where: { orgId } });
    await tx.importBatch.deleteMany({ where: { orgId } });
    await tx.term.deleteMany({ where: { orgId } });
    await tx.academicYear.deleteMany({ where: { orgId } });
    return { users: users.count };
  });
}
