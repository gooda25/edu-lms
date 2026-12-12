import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError } from "../core/middleware";
import { listOf } from "../core/paging";
import { toCsv } from "../core/tabular";
import { courseAccess, need } from "../services/courseAccess";
import { gradeFor, scaleFor } from "../services/finalGrades";
import { gradebookItems, scoreMatrix, totals } from "../services/gradebook";
import { emitCourseCompleted, emitFinalGrades } from "../services/integration/events";

export const finalGradesRouter = Router();
finalGradesRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const bad = (code: string, ar: string, en: string, status = 400) => new HttpError(status, code, ar, en);
const D = (n: number | string) => new Prisma.Decimal(n);

// المقياس الفعلي للشعبة
finalGradesRouter.get("/:sectionId/grade-scale", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor", "grader"], req);
  res.json(await scaleFor(ctx.section.orgId, ctx.section.gradeScaleId));
}));
finalGradesRouter.put("/:sectionId/grade-scale", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  const b = z.object({ scaleId: z.string().nullable() }).parse(req.body);
  if (ctx.section.gradesFinalizedAt) throw bad("grades_frozen", "الدرجات النهائية اتقفلت", "Final grades are frozen", 409);
  if (b.scaleId && !(await prisma.gradeScale.findFirst({ where: { id: b.scaleId, orgId: ctx.section.orgId } }))) throw bad("not_found", "المقياس غير موجود", "Scale not found", 404);
  await prisma.section.update({ where: { id: ctx.section.id }, data: { gradeScaleId: b.scaleId } });
  res.json({ ok: true });
}));

// طلاب الشعبة ومعاها سكاشنها (المحرر بس: الإقفال لكل الطلاب)
async function allStudents(sectionId: string) {
  const en = await prisma.enrollment.findMany({ where: { status: "active", section: { OR: [{ id: sectionId }, { parentId: sectionId }] } }, select: { student: { select: { id: true, name: true, student: { select: { studentNo: true } } } } } });
  const m = new Map(en.map((e) => [e.student.id, { id: e.student.id, name: e.student.name, studentNo: e.student.student?.studentNo ?? "" }]));
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, "ar"));
}

// إقفال الدرجات النهائية. التسليم الغايب بعد موعده = صفر. العمل المسلَّم وما اتصحّحش بيوقف الإقفال إلا لو allowUngraded.
finalGradesRouter.post("/:sectionId/finalize", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  const b = z.object({ allowUngraded: z.boolean().default(false) }).parse(req.body ?? {});
  if (ctx.section.gradesFinalizedAt) throw bad("already_finalized", "الدرجات النهائية اتقفلت قبل كده", "Final grades are already finalized", 409);
  const [items, cats, students, scale] = await Promise.all([
    gradebookItems(ctx.section.id),
    prisma.gradeCategory.findMany({ where: { sectionId: ctx.section.id }, orderBy: { position: "asc" } }),
    allStudents(ctx.section.id), scaleFor(ctx.section.orgId, ctx.section.gradeScaleId),
  ]);
  if (!students.length) throw bad("no_students", "مفيش طلاب في الشعبة", "No students in the section");
  const matrix = await scoreMatrix(items, students.map((s) => s.id), false);
  const rows = students.map((s) => {
    const cells = matrix.get(s.id)!;
    const ungraded = [...cells.values()].filter((c) => c.status === "submitted").length;
    const eff = new Map([...cells].map(([k, c]) => [k, c.status === "missing" ? { ...c, score: D(0), status: "graded" as const } : c]));
    const pct = totals(items, cats, eff).percent ?? D(0);
    return { s, ungraded, pct };
  });
  const pending = rows.reduce((a, r) => a + r.ungraded, 0);
  if (pending && !b.allowUngraded) throw bad("ungraded_work", `فيه ${pending} عمل مسلَّم ولم يُصحَّح`, `${pending} submitted items are not graded yet`, 409);
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    // الإقفال مرة واحدة حتى لو طلبين في نفس اللحظة
    const claimed = await tx.section.updateMany({ where: { id: ctx.section.id, gradesFinalizedAt: null }, data: { gradesFinalizedAt: now, gradesFinalizedBy: req.user.id } });
    if (claimed.count !== 1) throw bad("already_finalized", "الدرجات النهائية اتقفلت قبل كده", "Final grades are already finalized", 409);
    await tx.sectionGrade.createMany({ data: rows.map((r) => { const g = gradeFor(scale.bands, r.pct); return { orgId: ctx.section.orgId, sectionId: ctx.section.id, studentId: r.s.id, percent: r.pct, letter: g.letter, points: g.points, finalizedAt: now, finalizedBy: req.user.id }; }) });
  });
  await audit(req, { action: "section.grades_finalized", schoolId: ctx.section.schoolId, targetType: "Section", targetId: ctx.section.id, meta: { students: rows.length, ungraded: pending, scale: scale.name } });
  // نبلّغ SMS بالدرجات النهائية (بمعرّف الطالب عندهم). فشل التبليغ مبيمنعش الإقفال، والطابور بيعيد.
  await emitFinalGrades(ctx.section.orgId, ctx.section, await prisma.sectionGrade.findMany({ where: { sectionId: ctx.section.id }, select: { id: true, studentId: true, percent: true, letter: true } }), now).catch((e) => console.error("[integration] final grades", e));
  // الطلاب اللي خلّصوا كل الدروس بيتبلّغ SMS بإكمالهم المقرر
  await emitCourseCompleted(ctx.section.orgId, ctx.section, rows.map((r) => r.s.id), now).catch((e) => console.error("[integration] course completed", e));
  res.json({ ok: true, result: { students: rows.length, ungraded: pending } });
}));

const shape = (g: { studentId: string; percent: Prisma.Decimal; letter: string; points: Prisma.Decimal; finalizedAt: Date }) => ({ studentId: g.studentId, percent: g.percent.toFixed(2), letter: g.letter, points: g.points.toFixed(2), finalizedAt: g.finalizedAt });

finalGradesRouter.get("/:sectionId/final-grades", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId);
  if (!ctx.section.gradesFinalizedAt) return res.json({ finalized: false, ...listOf([]) });
  let ids: string[] | null = null;
  if (ctx.role === "student") ids = [req.user.id];
  else if (ctx.role === "guardian") ids = ctx.childIds;
  else if (ctx.role === "grader") throw bad("permission_denied", "ليس لديك صلاحية", "Permission denied", 403);
  const rows = await prisma.sectionGrade.findMany({ where: { sectionId: ctx.section.id, ...(ids ? { studentId: { in: ids } } : {}) }, orderBy: { percent: "desc" } });
  const names = new Map((await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.studentId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  res.json({ finalized: true, finalizedAt: ctx.section.gradesFinalizedAt, ...listOf(rows.map((r) => ({ ...shape(r), name: names.get(r.studentId) ?? "" }))) });
}));

// تعديل بعد الإقفال: بسبب مكتوب (5 حروف على الأقل)، والسجل بيتحفظ ومبيتعدّلش
finalGradesRouter.post("/:sectionId/final-grades/:studentId/amend", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  if (!ctx.section.gradesFinalizedAt) throw bad("not_finalized", "الدرجات لم تُقفل بعد", "Grades are not finalized yet", 409);
  const b = z.object({ percent: z.number().min(0).max(100), reason: z.string().trim().min(5).max(500) }).parse(req.body);
  const g = await prisma.sectionGrade.findUnique({ where: { sectionId_studentId: { sectionId: ctx.section.id, studentId: req.params.studentId } } });
  if (!g) throw bad("not_found", "غير موجود", "Not found", 404);
  const scale = await scaleFor(ctx.section.orgId, ctx.section.gradeScaleId);
  const after = D(b.percent).toDecimalPlaces(2), na = gradeFor(scale.bands, after);
  await prisma.$transaction([
    prisma.sectionGradeAmendment.create({ data: { orgId: g.orgId, sectionGradeId: g.id, beforePercent: g.percent, beforeLetter: g.letter, afterPercent: after, afterLetter: na.letter, reason: b.reason, amendedBy: req.user.id } }),
    prisma.sectionGrade.update({ where: { id: g.id }, data: { percent: after, letter: na.letter, points: na.points } }),
  ]);
  await audit(req, { action: "section.grade_amended", schoolId: ctx.section.schoolId, targetType: "SectionGrade", targetId: g.id, meta: { from: g.percent.toFixed(2), to: after.toFixed(2) } });
  await emitFinalGrades(ctx.section.orgId, ctx.section, [{ id: g.id, studentId: g.studentId, percent: after, letter: na.letter }]).catch((e) => console.error("[integration] amend grade", e));
  res.json({ ok: true, result: { percent: after.toFixed(2), letter: na.letter, points: na.points.toFixed(2) } });
}));
finalGradesRouter.get("/:sectionId/final-grades/:studentId/amendments", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  const g = await prisma.sectionGrade.findUnique({ where: { sectionId_studentId: { sectionId: ctx.section.id, studentId: req.params.studentId } }, include: { amendments: { orderBy: { at: "asc" } } } });
  if (!g) throw bad("not_found", "غير موجود", "Not found", 404);
  res.json(listOf(g.amendments.map((a) => ({ at: a.at, before: { percent: a.beforePercent.toFixed(2), letter: a.beforeLetter }, after: { percent: a.afterPercent.toFixed(2), letter: a.afterLetter }, reason: a.reason, by: a.amendedBy }))));
}));

finalGradesRouter.get("/:sectionId/final-grades.csv", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  if (!ctx.section.gradesFinalizedAt) throw bad("not_finalized", "الدرجات لم تُقفل بعد", "Grades are not finalized yet", 409);
  const rows = await prisma.sectionGrade.findMany({ where: { sectionId: ctx.section.id }, orderBy: { percent: "desc" } });
  const us = new Map((await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.studentId) } }, select: { id: true, name: true, student: { select: { studentNo: true } } } })).map((u) => [u.id, u]));
  const course = await prisma.course.findUniqueOrThrow({ where: { id: ctx.section.courseId }, select: { code: true } });
  await audit(req, { action: "section.final_grades_exported", schoolId: ctx.section.schoolId, targetType: "Section", targetId: ctx.section.id, meta: { students: rows.length } });
  res.setHeader("content-type", "text/csv; charset=utf-8").setHeader("content-disposition", 'attachment; filename="final-grades.csv"');
  res.send(toCsv([["courseCode", "section", "studentNo", "name", "percent", "letter", "points"], ...rows.map((r) => [course.code, ctx.section.name, us.get(r.studentId)?.student?.studentNo ?? "", us.get(r.studentId)?.name ?? "", r.percent.toFixed(2), r.letter, r.points.toFixed(2)])]));
}));
