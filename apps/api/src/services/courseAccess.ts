import type { Request } from "express";
import type { Section } from "@prisma/client";
import { t } from "@lms/shared";
import { prisma } from "../core/db";
import { HttpError, scopeSchoolIds } from "../core/middleware";

// editor = يعدّل المحتوى ويصحّح (معلم/محاضر/منسق/أدمن). grader = يصحّح ويقرا بس (معيد).
// student = طالب مسجّل. guardian = ولي أمر لابنه (قراءة بعد الموافقة).
export type CourseRole = "editor" | "grader" | "student" | "guardian";
export type CourseCtx = { section: Section; role: CourseRole; childIds: string[] };

const nf = () => new HttpError(404, "not_found", "غير موجود", "Not found"); // 404 مش 403: ما نكشفش وجود الشعبة

export async function courseAccess(req: Request, sectionId: string): Promise<CourseCtx> {
  const u = req.user!;
  const section = await prisma.section.findFirst({ where: { id: sectionId, orgId: u.orgId } });
  if (!section) throw nf();

  if (u.kind === "student") {
    // الطالب في سكشن بيشوف محتوى المحاضرة الأم كمان
    const en = await prisma.enrollment.findFirst({ where: { studentId: u.id, status: "active", section: { OR: [{ id: section.id }, { parentId: section.id }] } } });
    if (!en) throw nf();
    return { section, role: "student", childIds: [] };
  }
  if (u.kind === "guardian") {
    const links = await prisma.guardianLink.findMany({ where: { guardianId: u.id }, select: { studentId: true } });
    const kids = await prisma.enrollment.findMany({ where: { studentId: { in: links.map((l) => l.studentId) }, status: "active", section: { OR: [{ id: section.id }, { parentId: section.id }] } }, select: { studentId: true } });
    if (!kids.length) throw nf();
    const ok = await prisma.consent.findMany({ where: { guardianId: u.id, kind: "data_processing", withdrawnAt: null, studentId: { in: kids.map((k) => k.studentId) } }, select: { studentId: true } });
    if (!ok.length) throw new HttpError(403, "consent_required", "الموافقة على معالجة البيانات مطلوبة", "Consent required");
    return { section, role: "guardian", childIds: ok.map((c) => c.studentId) };
  }

  // موظفين: لازم الشعبة في نطاقهم
  if (!(await scopeSchoolIds(req)).includes(section.schoolId)) throw nf();
  if (u.permissions.has("academic.manage")) return { section, role: "editor", childIds: [] };
  const kids = await prisma.section.findMany({ where: { parentId: section.id }, select: { id: true } });
  const staff = await prisma.sectionStaff.findMany({ where: { userId: u.id, sectionId: { in: [section.id, ...(section.parentId ? [section.parentId] : []), ...kids.map((k) => k.id)] } } });
  // منسق المقرر: محرر على كل شعب نفس المقرر في نفس الترم
  const coordinator = await prisma.sectionStaff.findFirst({ where: { userId: u.id, role: "coordinator", section: { orgId: u.orgId, courseId: section.courseId, termId: section.termId } } });
  if (coordinator) return { section, role: "editor", childIds: [] };
  if (!staff.length) throw nf();
  // معيد في السكشن بس = قراءة وتصحيح. أي دور تاني على الشعبة أو أبوها = تعديل.
  const direct = staff.filter((s) => s.sectionId === section.id || s.sectionId === section.parentId);
  const editor = direct.some((s) => s.role !== "ta");
  return { section, role: editor ? "editor" : "grader", childIds: [] };
}

export const need = (ctx: CourseCtx, roles: CourseRole[], req: Request) => {
  if (!roles.includes(ctx.role)) throw new HttpError(403, "permission_denied", "ليس لديك صلاحية", "Permission denied");
  void req; void t;
};
export const isStaff = (ctx: CourseCtx) => ctx.role === "editor" || ctx.role === "grader";
// الطالب وولي الأمر بيشوفوا المنشور فقط (publishedAt وصل)
export const visibleTo = (ctx: CourseCtx, publishedAt: Date | null, now = new Date()) => isStaff(ctx) || (!!publishedAt && publishedAt <= now);
