import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError } from "../core/middleware";
import { courseAccess, isStaff, need } from "../services/courseAccess";
import { sectionMastery } from "../services/mastery";

export const objectivesRouter = Router();
objectivesRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const nf = () => new HttpError(404, "not_found", "غير موجود", "Not found");

const body = z.object({ code: z.string().min(1).max(30), title: z.string().min(2).max(200), description: z.string().max(2000).optional(), position: z.number().int().min(0).max(1000).optional() });

// أهداف المقرر: المعلم المسؤول بس يعدّل، وكل أطراف الشعبة تشوف القايمة
objectivesRouter.get("/:sectionId/objectives", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId);
  const items = await prisma.learningObjective.findMany({ where: { orgId: ctx.section.orgId, courseId: ctx.section.courseId }, orderBy: [{ position: "asc" }, { code: "asc" }] });
  res.json({ items });
}));

objectivesRouter.post("/:sectionId/objectives", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  const b = body.parse(req.body);
  if (await prisma.learningObjective.findFirst({ where: { courseId: ctx.section.courseId, code: b.code } })) throw new HttpError(409, "objective_code_taken", "كود الهدف مستخدم", "Objective code already used");
  const o = await prisma.learningObjective.create({ data: { orgId: ctx.section.orgId, courseId: ctx.section.courseId, code: b.code, title: b.title, description: b.description, position: b.position ?? 0 } });
  await audit(req, { action: "objective.created", schoolId: ctx.section.schoolId, targetType: "LearningObjective", targetId: o.id });
  res.status(201).json({ id: o.id });
}));

async function objectiveOf(req: any, id: string) {
  const o = await prisma.learningObjective.findFirst({ where: { id, orgId: req.user.orgId } });
  if (!o) throw nf();
  // المعلم لازم يكون محرّر في شعبة من نفس المقرر
  const sec = await prisma.section.findFirst({ where: { courseId: o.courseId, orgId: o.orgId } });
  if (!sec) throw nf();
  const ctx = await courseAccess(req, sec.id); need(ctx, ["editor"], req);
  return { o, ctx };
}

objectivesRouter.patch("/objectives/:id", wrap(async (req, res) => {
  const { o } = await objectiveOf(req, req.params.id);
  const b = body.partial().parse(req.body);
  if (b.code && b.code !== o.code && (await prisma.learningObjective.findFirst({ where: { courseId: o.courseId, code: b.code } }))) throw new HttpError(409, "objective_code_taken", "كود الهدف مستخدم", "Objective code already used");
  await prisma.learningObjective.update({ where: { id: o.id }, data: b });
  res.json({ ok: true });
}));

objectivesRouter.delete("/objectives/:id", wrap(async (req, res) => {
  const { o } = await objectiveOf(req, req.params.id);
  // فك الربط من الأسئلة والتكليفات بدل ما تتمسح
  await prisma.$transaction([
    prisma.quizQuestion.updateMany({ where: { objectiveId: o.id }, data: { objectiveId: null } }),
    prisma.assignment.updateMany({ where: { objectiveId: o.id }, data: { objectiveId: null } }),
    prisma.learningObjective.delete({ where: { id: o.id } }),
  ]);
  res.json({ ok: true });
}));

// ربط سؤال بهدف (null يفك الربط). مقفول بعد ما طلاب يبدأوا الاختبار عشان نتايج الإتقان متتغيّرش بأثر رجعي.
objectivesRouter.patch("/quiz-questions/:id/objective", wrap(async (req, res) => {
  const b = z.object({ objectiveId: z.string().nullable() }).parse(req.body);
  const q = await prisma.quizQuestion.findFirst({ where: { id: req.params.id, quiz: { orgId: req.user.orgId } }, include: { quiz: true } });
  if (!q) throw nf();
  const ctx = await courseAccess(req, q.quiz.sectionId); need(ctx, ["editor"], req);
  if (b.objectiveId && !(await prisma.learningObjective.findFirst({ where: { id: b.objectiveId, orgId: ctx.section.orgId, courseId: ctx.section.courseId } }))) throw nf();
  await prisma.quizQuestion.update({ where: { id: q.id }, data: { objectiveId: b.objectiveId } });
  res.json({ ok: true });
}));

// تقرير الإتقان: المعلم يشوف الشعبة كلها، الطالب نفسه، ولي الأمر أبناءه (بنفس شروط الموافقة في courseAccess)
objectivesRouter.get("/:sectionId/mastery", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId);
  let students: { id: string; name: string }[];
  if (isStaff(ctx)) {
    const en = await prisma.enrollment.findMany({ where: { sectionId: ctx.section.id, status: "active" }, include: { student: { select: { id: true, name: true } } } });
    students = en.map((e) => e.student);
  } else if (ctx.role === "student") students = await prisma.user.findMany({ where: { id: req.user.id }, select: { id: true, name: true } });
  else students = await prisma.user.findMany({ where: { id: { in: ctx.childIds }, orgId: req.user.orgId }, select: { id: true, name: true } });
  const m = await sectionMastery(ctx.section, students.map((s) => s.id));
  const rows = students.map((s) => ({ student: s, objectives: m.objectives.map((o) => ({ objectiveId: o.id, ...m.cellOf(s.id, o.id) })) }));
  // ملخص الشعبة لكل هدف (للمعلم): عدد الطلاب في كل مستوى
  const summary = isStaff(ctx) ? m.objectives.map((o) => {
    const lv = { none: 0, beginning: 0, developing: 0, proficient: 0 };
    for (const r of rows) lv[r.objectives.find((x) => x.objectiveId === o.id)!.level] += 1;
    return { objectiveId: o.id, levels: lv };
  }) : undefined;
  res.json({ objectives: m.objectives.map((o) => ({ id: o.id, code: o.code, title: o.title })), thresholds: m.thresholds, rows, summary });
}));

// توصيات المذاكرة (مسار متكيّف مبسّط): للأهداف اللي الطالب لسه مش متقنها، الدروس المنشورة المربوطة بيها وماكملهاش.
// بتتحسب من الإتقان الفعلي، ومفيش نموذج تعلّم آلي. الأضعف الأول.
objectivesRouter.get("/:sectionId/recommendations", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["student", "guardian"], req);
  const studentId = ctx.role === "student" ? req.user.id : (req.query.studentId as string);
  if (!studentId || (ctx.role === "guardian" && !ctx.childIds.includes(studentId))) throw nf();
  const m = await sectionMastery(ctx.section, [studentId]);
  const weak = m.objectives.map((o) => ({ o, c: m.cellOf(studentId, o.id) })).filter((x) => x.c.level === "beginning" || x.c.level === "developing")
    .sort((a, b) => (a.c.percent ?? 0) - (b.c.percent ?? 0));
  const lessons = weak.length ? await prisma.lesson.findMany({ where: { sectionId: ctx.section.id, objectiveId: { in: weak.map((w) => w.o.id) }, publishedAt: { lte: new Date() } }, select: { id: true, title: true, objectiveId: true, progress: { where: { studentId }, select: { lessonId: true } } } }) : [];
  res.json({ items: weak.map((w) => ({ objective: { id: w.o.id, code: w.o.code, title: w.o.title }, percent: w.c.percent, level: w.c.level, lessons: lessons.filter((l) => l.objectiveId === w.o.id && !l.progress.length).map((l) => ({ id: l.id, title: l.title })) })) });
}));
