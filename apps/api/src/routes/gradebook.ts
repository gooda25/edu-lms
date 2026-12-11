import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError } from "../core/middleware";
import { listOf } from "../core/paging";
import { toCsv } from "../core/tabular";
import { courseAccess, need, type CourseCtx } from "../services/courseAccess";
import { assertNotFrozen } from "../services/finalGrades";
import { gradebookItems, scoreMatrix, totals } from "../services/gradebook";

export const gradebookRouter = Router();
gradebookRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const nf = () => new HttpError(404, "not_found", "غير موجود", "Not found");
const bad = (code: string, ar: string, en: string, status = 400) => new HttpError(status, code, ar, en);
const fx = (n: Prisma.Decimal | null | undefined) => (n == null ? null : n.toFixed(2));

// ---------- الفئات والأوزان ----------
gradebookRouter.get("/:sectionId/categories", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId);
  const cats = await prisma.gradeCategory.findMany({ where: { sectionId: ctx.section.id }, orderBy: { position: "asc" } });
  res.json(listOf(cats.map((c) => ({ id: c.id, name: c.name, weightPercent: c.weightPercent.toFixed(2) }))));
}));
const cat = z.object({ name: z.string().min(1).max(80), weightPercent: z.number().min(0).max(100) });
gradebookRouter.post("/:sectionId/categories", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req); await assertNotFrozen(ctx.section.id);
  const b = cat.parse(req.body);
  const sum = (await prisma.gradeCategory.aggregate({ where: { sectionId: ctx.section.id }, _sum: { weightPercent: true } }))._sum.weightPercent ?? new Prisma.Decimal(0);
  if (sum.add(b.weightPercent).gt(100)) throw bad("weights_exceed_100", "مجموع الأوزان أكبر من 100", "Weights exceed 100", 409);
  const c = await prisma.gradeCategory.create({ data: { orgId: ctx.section.orgId, sectionId: ctx.section.id, name: b.name, weightPercent: new Prisma.Decimal(b.weightPercent), position: await prisma.gradeCategory.count({ where: { sectionId: ctx.section.id } }) } });
  res.status(201).json({ id: c.id });
}));
gradebookRouter.patch("/categories/:id", wrap(async (req, res) => {
  const c = await prisma.gradeCategory.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!c) throw nf();
  const ctx = await courseAccess(req, c.sectionId); need(ctx, ["editor"], req); await assertNotFrozen(ctx.section.id);
  const b = cat.partial().parse(req.body);
  if (b.weightPercent !== undefined) {
    const others = (await prisma.gradeCategory.aggregate({ where: { sectionId: c.sectionId, id: { not: c.id } }, _sum: { weightPercent: true } }))._sum.weightPercent ?? new Prisma.Decimal(0);
    if (others.add(b.weightPercent).gt(100)) throw bad("weights_exceed_100", "مجموع الأوزان أكبر من 100", "Weights exceed 100", 409);
  }
  await prisma.gradeCategory.update({ where: { id: c.id }, data: { name: b.name, weightPercent: b.weightPercent === undefined ? undefined : new Prisma.Decimal(b.weightPercent) } });
  res.json({ ok: true });
}));
gradebookRouter.delete("/categories/:id", wrap(async (req, res) => {
  const c = await prisma.gradeCategory.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!c) throw nf();
  const ctx = await courseAccess(req, c.sectionId); need(ctx, ["editor"], req); await assertNotFrozen(ctx.section.id);
  await prisma.$transaction([
    prisma.assignment.updateMany({ where: { categoryId: c.id }, data: { categoryId: null } }),
    prisma.quiz.updateMany({ where: { categoryId: c.id }, data: { categoryId: null } }),
    prisma.manualGradeItem.updateMany({ where: { categoryId: c.id }, data: { categoryId: null } }),
    prisma.gradeCategory.delete({ where: { id: c.id } }),
  ]);
  res.json({ ok: true });
}));
// ربط تكليف أو اختبار بفئة
gradebookRouter.put("/:sectionId/items/:kind/:id/category", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req); await assertNotFrozen(ctx.section.id);
  const { categoryId } = z.object({ categoryId: z.string().nullable() }).parse(req.body);
  if (categoryId && !(await prisma.gradeCategory.findFirst({ where: { id: categoryId, sectionId: ctx.section.id } }))) throw bad("category_not_found", "الفئة غير موجودة", "Category not found");
  const where = { id: req.params.id, sectionId: ctx.section.id };
  const r = req.params.kind === "assignment" ? await prisma.assignment.updateMany({ where, data: { categoryId } }) : req.params.kind === "quiz" ? await prisma.quiz.updateMany({ where, data: { categoryId } }) : req.params.kind === "manual" ? await prisma.manualGradeItem.updateMany({ where, data: { categoryId } }) : { count: 0 };
  if (!r.count) throw nf();
  res.json({ ok: true });
}));

// ---------- عناصر يدوية ----------
const manual = z.object({ title: z.string().min(1).max(150), maxPoints: z.number().positive().max(10000), categoryId: z.string().nullable().optional(), publish: z.boolean().default(false) });
gradebookRouter.post("/:sectionId/manual-items", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req); await assertNotFrozen(ctx.section.id);
  const b = manual.parse(req.body);
  if (b.categoryId && !(await prisma.gradeCategory.findFirst({ where: { id: b.categoryId, sectionId: ctx.section.id } }))) throw bad("category_not_found", "الفئة غير موجودة", "Category not found");
  const m = await prisma.manualGradeItem.create({ data: { orgId: ctx.section.orgId, sectionId: ctx.section.id, title: b.title, maxPoints: new Prisma.Decimal(b.maxPoints), categoryId: b.categoryId ?? null, publishedAt: b.publish ? new Date() : null } });
  res.status(201).json({ id: m.id });
}));
gradebookRouter.patch("/manual-items/:id", wrap(async (req, res) => {
  const m = await prisma.manualGradeItem.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!m) throw nf();
  const ctx = await courseAccess(req, m.sectionId); need(ctx, ["editor"], req); await assertNotFrozen(ctx.section.id);
  const b = z.object({ publish: z.boolean().optional(), title: z.string().min(1).max(150).optional() }).parse(req.body);
  await prisma.manualGradeItem.update({ where: { id: m.id }, data: { title: b.title, publishedAt: b.publish === undefined ? undefined : b.publish ? m.publishedAt ?? new Date() : null } });
  res.json({ ok: true });
}));
gradebookRouter.put("/manual-items/:id/scores", wrap(async (req, res) => {
  const m = await prisma.manualGradeItem.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!m) throw nf();
  const ctx = await courseAccess(req, m.sectionId); need(ctx, ["editor", "grader"], req); await assertNotFrozen(ctx.section.id);
  const b = z.object({ scores: z.array(z.object({ studentId: z.string(), score: z.number().min(0).nullable(), feedback: z.string().max(2000).optional() })).min(1).max(1000) }).parse(req.body);
  const allowed = new Set((await visibleStudents(req, ctx)).map((s) => s.id));
  for (const s of b.scores) {
    if (!allowed.has(s.studentId)) throw nf();
    if (s.score !== null && new Prisma.Decimal(s.score).gt(m.maxPoints)) throw bad("score_exceeds_max", `الدرجة أكبر من ${m.maxPoints.toFixed(2)}`, `Score exceeds ${m.maxPoints.toFixed(2)}`);
  }
  await prisma.$transaction(b.scores.map((s) => s.score === null
    ? prisma.manualGrade.deleteMany({ where: { itemId: m.id, studentId: s.studentId } })
    : prisma.manualGrade.upsert({ where: { itemId_studentId: { itemId: m.id, studentId: s.studentId } }, update: { score: new Prisma.Decimal(s.score), feedback: s.feedback, gradedBy: req.user.id, gradedAt: new Date() }, create: { itemId: m.id, studentId: s.studentId, score: new Prisma.Decimal(s.score), feedback: s.feedback, gradedBy: req.user.id } })));
  await audit(req, { action: "manual_grades.saved", schoolId: ctx.section.schoolId, targetType: "ManualGradeItem", targetId: m.id, meta: { count: b.scores.length } });
  res.json({ ok: true, result: { saved: b.scores.length } });
}));

// طلاب الشعبة (ومعاها سكاشنها). المعيد بيشوف سكشنه بس.
async function visibleStudents(req: any, ctx: CourseCtx) {
  const en = await prisma.enrollment.findMany({ where: { status: "active", section: { OR: [{ id: ctx.section.id }, { parentId: ctx.section.id }] } }, select: { studentId: true, section: { select: { id: true } }, student: { select: { id: true, name: true } } } });
  let rows = en;
  if (ctx.role === "grader") {
    const mine = new Set((await prisma.sectionStaff.findMany({ where: { userId: req.user.id }, select: { sectionId: true } })).map((s) => s.sectionId));
    rows = en.filter((e) => mine.has(e.section.id));
  }
  const uniq = new Map(rows.map((r) => [r.studentId, r.student]));
  return [...uniq.values()].sort((a, b) => a.name.localeCompare(b.name, "ar"));
}

// ---------- دفتر الدرجات (المعلم) ----------
async function buildBook(req: any, ctx: CourseCtx) {
  const [items, cats, students] = await Promise.all([gradebookItems(ctx.section.id), prisma.gradeCategory.findMany({ where: { sectionId: ctx.section.id }, orderBy: { position: "asc" } }), visibleStudents(req, ctx)]);
  const matrix = await scoreMatrix(items, students.map((s) => s.id), false);
  return { items, cats, students, rows: students.map((s) => ({ student: s, cells: matrix.get(s.id)!, total: totals(items, cats, matrix.get(s.id)!) })) };
}
gradebookRouter.get("/:sectionId/gradebook", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor", "grader"], req);
  const b = await buildBook(req, ctx);
  res.json({
    items: b.items.map((i) => ({ key: i.key, kind: i.kind, id: i.id, title: i.title, maxPoints: i.max.toFixed(2), categoryId: i.categoryId, dueAt: i.dueAt })),
    categories: b.cats.map((c) => ({ id: c.id, name: c.name, weightPercent: c.weightPercent.toFixed(2) })),
    students: b.rows.map((r) => ({ id: r.student.id, name: r.student.name, total: r.total.percent?.toFixed(2) ?? null, byCategory: r.total.byCategory, cells: Object.fromEntries([...r.cells].map(([k, c]) => [k, { score: fx(c.score), status: c.status, late: c.late }])) })),
  });
}));
gradebookRouter.get("/:sectionId/gradebook.csv", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  const b = await buildBook(req, ctx);
  await audit(req, { action: "gradebook.exported", schoolId: ctx.section.schoolId, targetType: "Section", targetId: ctx.section.id, meta: { students: b.rows.length } });
  res.setHeader("content-type", "text/csv; charset=utf-8").setHeader("content-disposition", 'attachment; filename="gradebook.csv"');
  res.send(toCsv([["name", ...b.items.map((i) => `${i.title} (${i.max.toFixed(2)})`), "total_percent"], ...b.rows.map((r) => [r.student.name, ...b.items.map((i) => fx(r.cells.get(i.key)?.score) ?? ""), r.total.percent?.toFixed(2) ?? ""])]));
}));

// ---------- درجاتي (الطالب) ودرجات الابن (ولي الأمر) ----------
async function gradesFor(ctx: CourseCtx, studentId: string) {
  const items = await gradebookItems(ctx.section.id);
  const cats = await prisma.gradeCategory.findMany({ where: { sectionId: ctx.section.id }, orderBy: { position: "asc" } });
  const cells = (await scoreMatrix(items, [studentId], true)).get(studentId)!;
  const t = totals(items, cats, cells);
  return { items: items.map((i) => { const c = cells.get(i.key)!; return { key: i.key, kind: i.kind, title: i.title, maxPoints: i.max.toFixed(2), categoryId: i.categoryId, dueAt: i.dueAt, score: fx(c.score), status: c.status === "not_released" ? "submitted" : c.status, late: c.late }; }), categories: t.byCategory, total: t.percent?.toFixed(2) ?? null, gradedItems: t.gradedItems };
}
gradebookRouter.get("/:sectionId/my-grades", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["student"], req);
  res.json(await gradesFor(ctx, req.user.id));
}));
gradebookRouter.get("/:sectionId/children/:studentId/grades", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["guardian"], req);
  if (!ctx.childIds.includes(req.params.studentId)) throw nf();
  await audit(req, { action: "student.viewed", schoolId: ctx.section.schoolId, targetType: "Student", targetId: req.params.studentId, meta: { grades: true } });
  res.json(await gradesFor(ctx, req.params.studentId));
}));
