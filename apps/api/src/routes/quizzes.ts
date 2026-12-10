import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError } from "../core/middleware";
import { listOf } from "../core/paging";
import { courseAccess, isStaff, need, visibleTo } from "../services/courseAccess";
import { sectionRecipients } from "../services/notifications/audience";
import { notify } from "../services/notifications/engine";

export const quizzesRouter = Router();
quizzesRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const nf = () => new HttpError(404, "not_found", "غير موجود", "Not found");
const bad = (code: string, ar: string, en: string, status = 400) => new HttpError(status, code, ar, en);
const GRACE_MS = 10_000; // سماح بسيط لتأخر الشبكة عند تسليم آخر لحظة
const dec = (n: Prisma.Decimal | null) => (n === null ? null : n.toFixed(2));

// ترتيب عشوائي ثابت لكل محاولة (نفس الطالب يشوف نفس الترتيب لو فتح تاني، وكل طالب ترتيب مختلف)
function shuffled<T>(arr: T[], seed: string): T[] {
  const a = [...arr];
  let h = crypto.createHash("sha256").update(seed).digest().readUInt32LE(0);
  const rnd = () => { h = (h + 0x6d2b79f5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}

const quizBody = z.object({
  title: z.string().min(2).max(200), instructions: z.string().max(20000).optional(),
  timeLimitMinutes: z.number().int().min(1).max(600).nullable().optional(),
  opensAt: z.string().datetime().nullable().optional(), closesAt: z.string().datetime().nullable().optional(),
  shuffleQuestions: z.boolean().default(false), shuffleOptions: z.boolean().default(false),
  maxAttempts: z.number().int().min(1).max(20).default(1), showAnswers: z.enum(["after_submit", "after_close", "never"]).default("after_close"),
  categoryId: z.string().nullable().optional(), publish: z.boolean().default(false),
});

async function checkCategory(req: any, sectionId: string, categoryId?: string | null) {
  if (categoryId && !(await prisma.gradeCategory.findFirst({ where: { id: categoryId, sectionId, orgId: req.user.orgId } }))) throw bad("category_not_found", "الفئة غير موجودة", "Category not found");
}

quizzesRouter.post("/:sectionId/quizzes", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  const b = quizBody.parse(req.body);
  if (b.opensAt && b.closesAt && new Date(b.closesAt) <= new Date(b.opensAt)) throw bad("invalid_window", "موعد الإغلاق قبل الفتح", "Closing is before opening");
  await checkCategory(req, ctx.section.id, b.categoryId);
  const q = await prisma.quiz.create({ data: { orgId: ctx.section.orgId, sectionId: ctx.section.id, title: b.title, instructions: b.instructions, timeLimitMinutes: b.timeLimitMinutes ?? null, opensAt: b.opensAt ? new Date(b.opensAt) : null, closesAt: b.closesAt ? new Date(b.closesAt) : null, shuffleQuestions: b.shuffleQuestions, shuffleOptions: b.shuffleOptions, maxAttempts: b.maxAttempts, showAnswers: b.showAnswers, categoryId: b.categoryId ?? null, publishedAt: b.publish ? new Date() : null, createdBy: req.user.id } });
  await audit(req, { action: "quiz.created", schoolId: ctx.section.schoolId, targetType: "Quiz", targetId: q.id });
  res.status(201).json({ id: q.id });
}));

async function quizOf(req: any, id: string, roles: ("editor" | "grader" | "student" | "guardian")[]) {
  const quiz = await prisma.quiz.findFirst({ where: { id, orgId: req.user.orgId }, include: { questions: { orderBy: { position: "asc" } } } });
  if (!quiz) throw nf();
  const ctx = await courseAccess(req, quiz.sectionId); need(ctx, roles, req);
  if (!visibleTo(ctx, quiz.publishedAt)) throw nf();
  return { quiz, ctx };
}

quizzesRouter.patch("/quizzes/:id", wrap(async (req, res) => {
  const { quiz } = await quizOf(req, req.params.id, ["editor"]);
  const b = quizBody.partial().parse(req.body);
  await checkCategory(req, quiz.sectionId, b.categoryId);
  const started = await prisma.quizAttempt.count({ where: { quizId: quiz.id } });
  // شروط الاختبار (وقت، محاولات، خلط) مبتتغيّرش بعد ما حد بدأ (عدل للجميع)
  if (started && (b.timeLimitMinutes !== undefined || b.maxAttempts !== undefined || b.shuffleQuestions !== undefined || b.shuffleOptions !== undefined)) throw bad("quiz_has_attempts", "بدأ طلاب الاختبار فلا تتغيّر شروطه", "Students already started; rules can no longer change", 409);
  const wasPublished = !!quiz.publishedAt;
  await prisma.quiz.update({ where: { id: quiz.id }, data: { title: b.title, instructions: b.instructions, timeLimitMinutes: b.timeLimitMinutes, opensAt: b.opensAt === undefined ? undefined : b.opensAt ? new Date(b.opensAt) : null, closesAt: b.closesAt === undefined ? undefined : b.closesAt ? new Date(b.closesAt) : null, shuffleQuestions: b.shuffleQuestions, shuffleOptions: b.shuffleOptions, maxAttempts: b.maxAttempts, showAnswers: b.showAnswers, categoryId: b.categoryId, publishedAt: b.publish === undefined ? undefined : b.publish ? quiz.publishedAt ?? new Date() : null } });
  if (b.publish && !wasPublished) {
    const to = await sectionRecipients(quiz.orgId, quiz.sectionId, "both");
    if (to.length) await notify({ orgId: quiz.orgId, recipients: to, type: "quiz.published", category: "academic", title: "اختبار جديد", body: b.title ?? quiz.title, data: { sectionId: quiz.sectionId } });
  }
  res.json({ ok: true });
}));

const qBody = z.object({
  kind: z.enum(["mcq", "true_false"]), text: z.string().min(1).max(5000),
  options: z.array(z.string().min(1).max(500)).min(2).max(6).optional(), correctIndex: z.number().int().min(0).optional(), correctBool: z.boolean().optional(),
  points: z.number().positive().max(1000).default(1),
});
function questionData(b: z.infer<typeof qBody>) {
  if (b.kind === "true_false") {
    if (b.correctBool === undefined) throw bad("correct_required", "حدد الإجابة الصحيحة", "Specify the correct answer");
    return { options: [{ id: "true", text: "صح" }, { id: "false", text: "خطأ" }], correct: b.correctBool ? "true" : "false" };
  }
  if (!b.options || b.correctIndex === undefined || b.correctIndex >= b.options.length) throw bad("correct_required", "حدد الخيارات والإجابة الصحيحة", "Specify options and the correct answer");
  const ids = b.options.map((_, i) => String.fromCharCode(97 + i)); // a, b, c...
  return { options: b.options.map((text, i) => ({ id: ids[i]!, text })), correct: ids[b.correctIndex]! };
}
async function lockedQuiz(quizId: string) {
  if (await prisma.quizAttempt.count({ where: { quizId } })) throw bad("quiz_has_attempts", "بدأ طلاب الاختبار فلا تتغيّر أسئلته", "Students already started; questions can no longer change", 409);
}

quizzesRouter.post("/quizzes/:id/questions", wrap(async (req, res) => {
  const { quiz } = await quizOf(req, req.params.id, ["editor"]);
  await lockedQuiz(quiz.id);
  const b = qBody.parse(req.body);
  const d = questionData(b);
  const pos = (quiz.questions.at(-1)?.position ?? -1) + 1;
  const q = await prisma.quizQuestion.create({ data: { quizId: quiz.id, position: pos, kind: b.kind, text: b.text, options: d.options, correct: d.correct, points: new Prisma.Decimal(b.points) } });
  res.status(201).json({ id: q.id });
}));
quizzesRouter.delete("/quiz-questions/:id", wrap(async (req, res) => {
  const q = await prisma.quizQuestion.findFirst({ where: { id: req.params.id, quiz: { orgId: req.user.orgId } } });
  if (!q) throw nf();
  await quizOf(req, q.quizId, ["editor"]); await lockedQuiz(q.quizId);
  await prisma.quizQuestion.delete({ where: { id: q.id } });
  res.json({ ok: true });
}));

const total = (qs: { points: Prisma.Decimal }[]) => qs.reduce((a, q) => a.add(q.points), new Prisma.Decimal(0));
function gradeAnswers(qs: { id: string; correct: string; points: Prisma.Decimal }[], answers: Record<string, string>) {
  return qs.reduce((a, q) => (answers[q.id] === q.correct ? a.add(q.points) : a), new Prisma.Decimal(0));
}

// بيقفل المحاولة اللي وقتها خلص (تصحيح تلقائي بالإجابات المحفوظة). آمن للتكرار.
export async function finalizeAttempt(attemptId: string, status: "submitted" | "expired", now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const [a] = await tx.$queryRaw<{ id: string; status: string }[]>`SELECT id, status FROM quiz_attempts WHERE id = ${attemptId} FOR UPDATE`;
    if (!a || a.status !== "in_progress") return tx.quizAttempt.findUniqueOrThrow({ where: { id: attemptId } });
    const att = await tx.quizAttempt.findUniqueOrThrow({ where: { id: attemptId }, include: { quiz: { include: { questions: true } } } });
    const score = gradeAnswers(att.quiz.questions, att.answers as Record<string, string>);
    return tx.quizAttempt.update({ where: { id: attemptId }, data: { status, submittedAt: now, score, maxScore: total(att.quiz.questions) } });
  });
}
export async function finalizeExpiredAttempts(now = new Date()) {
  const due = await prisma.quizAttempt.findMany({ where: { status: "in_progress", deadlineAt: { lt: new Date(now.getTime() - GRACE_MS) } }, select: { id: true, deadlineAt: true }, take: 500 });
  for (const d of due) await finalizeAttempt(d.id, "expired", d.deadlineAt ?? now);
  return due.length;
}

const studentQuestions = (quiz: { shuffleQuestions: boolean; shuffleOptions: boolean; questions: any[] }, seed: string) => {
  const qs = quiz.shuffleQuestions ? shuffled(quiz.questions, seed + ":q") : quiz.questions;
  // الإجابة الصح مبتتبعتش للطالب أثناء المحاولة
  return qs.map((q: any, i: number) => ({ id: q.id, number: i + 1, kind: q.kind, text: q.text, points: dec(q.points), options: quiz.shuffleOptions && q.kind === "mcq" ? shuffled(q.options as any[], seed + ":" + q.id) : q.options }));
};

quizzesRouter.get("/:sectionId/quizzes", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId);
  const now = new Date();
  const list = await prisma.quiz.findMany({ where: { sectionId: ctx.section.id, ...(isStaff(ctx) ? {} : { publishedAt: { lte: now } }) }, include: { _count: { select: { questions: true } } }, orderBy: { createdAt: "asc" } });
  const mine = ctx.role === "student" ? await prisma.quizAttempt.findMany({ where: { studentId: req.user.id, quizId: { in: list.map((q) => q.id) } }, orderBy: { attempt: "asc" } }) : [];
  res.json(listOf(list.map((q) => {
    const my = mine.filter((a) => a.quizId === q.id);
    const state = q.closesAt && now > q.closesAt ? "closed" : q.opensAt && now < q.opensAt ? "upcoming" : "open";
    return { id: q.id, title: q.title, timeLimitMinutes: q.timeLimitMinutes, opensAt: q.opensAt, closesAt: q.closesAt, maxAttempts: q.maxAttempts, questions: q._count.questions, published: !!q.publishedAt, state,
      ...(ctx.role === "student" ? { attempts: my.map((a) => ({ id: a.id, attempt: a.attempt, status: a.status, score: a.status === "in_progress" ? null : dec(a.score), maxScore: a.status === "in_progress" ? null : dec(a.maxScore) })), attemptsLeft: Math.max(0, q.maxAttempts - my.filter((a) => a.status !== "in_progress").length) } : {}) };
  })));
}));

quizzesRouter.get("/quizzes/:id", wrap(async (req, res) => {
  const { quiz } = await quizOf(req, req.params.id, ["editor", "grader"]);
  res.json({ id: quiz.id, title: quiz.title, instructions: quiz.instructions, timeLimitMinutes: quiz.timeLimitMinutes, opensAt: quiz.opensAt, closesAt: quiz.closesAt, maxAttempts: quiz.maxAttempts, showAnswers: quiz.showAnswers, published: !!quiz.publishedAt, questions: quiz.questions.map((q) => ({ id: q.id, kind: q.kind, text: q.text, options: q.options, correct: q.correct, points: dec(q.points) })) });
}));

// ---------- محاولة الطالب ----------
quizzesRouter.post("/quizzes/:id/start", wrap(async (req, res) => {
  const { quiz } = await quizOf(req, req.params.id, ["student"]);
  const now = new Date();
  if (!quiz.questions.length) throw bad("quiz_empty", "الاختبار بلا أسئلة", "The quiz has no questions", 409);
  if (quiz.opensAt && now < quiz.opensAt) throw bad("quiz_not_open", "الاختبار لم يفتح بعد", "The quiz is not open yet", 409);
  if (quiz.closesAt && now > quiz.closesAt) throw bad("quiz_closed", "انتهى وقت الاختبار", "The quiz is closed", 409);
  // أرقام المحاولات بتتحسب مع قفل الاختبار عشان طلبين متزامنين ميعملوش محاولتين
  const att = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM quizzes WHERE id = ${quiz.id} FOR UPDATE`;
    const mine = await tx.quizAttempt.findMany({ where: { quizId: quiz.id, studentId: req.user.id }, orderBy: { attempt: "asc" } });
    const open = mine.find((a) => a.status === "in_progress");
    if (open) return { row: open, resumed: true as const };
    if (mine.length >= quiz.maxAttempts) throw bad("no_attempts_left", "استنفدت المحاولات", "No attempts left", 409);
    const limitEnd = quiz.timeLimitMinutes ? new Date(now.getTime() + quiz.timeLimitMinutes * 60000) : null;
    const deadline = limitEnd && quiz.closesAt ? new Date(Math.min(+limitEnd, +quiz.closesAt)) : limitEnd ?? quiz.closesAt;
    return { row: await tx.quizAttempt.create({ data: { orgId: quiz.orgId, quizId: quiz.id, studentId: req.user.id, attempt: mine.length + 1, seed: crypto.randomUUID(), startedAt: now, deadlineAt: deadline } }), resumed: false as const };
  });
  // محاولة وقتها خلص وطالب يرجع لها: بنقفلها ونبدأ العد من تاني (لو لسه فيه محاولات)
  if (att.resumed && att.row.deadlineAt && now.getTime() > att.row.deadlineAt.getTime() + GRACE_MS) {
    await finalizeAttempt(att.row.id, "expired", att.row.deadlineAt);
    throw bad("attempt_expired", "انتهى وقت المحاولة السابقة، ابدأ من جديد", "The previous attempt expired, start again", 409);
  }
  res.status(att.resumed ? 200 : 201).json({ attemptId: att.row.id, attempt: att.row.attempt, resumed: att.resumed, startedAt: att.row.startedAt, deadlineAt: att.row.deadlineAt, answers: att.row.answers, questions: studentQuestions(quiz, att.row.seed) });
}));

async function myAttempt(req: any, id: string) {
  const a = await prisma.quizAttempt.findFirst({ where: { id, studentId: req.user.id, orgId: req.user.orgId }, include: { quiz: { include: { questions: { orderBy: { position: "asc" } } } } } });
  if (!a) throw nf();
  return a;
}

quizzesRouter.put("/attempts/:id/answers", wrap(async (req, res) => {
  const a = await myAttempt(req, req.params.id);
  const b = z.object({ answers: z.record(z.string(), z.string().max(50)) }).parse(req.body);
  const now = new Date();
  if (a.status !== "in_progress") throw bad("attempt_closed", "المحاولة مقفولة", "The attempt is closed", 409);
  if (a.deadlineAt && now.getTime() > a.deadlineAt.getTime() + GRACE_MS) { await finalizeAttempt(a.id, "expired", a.deadlineAt); throw bad("attempt_expired", "انتهى وقت المحاولة", "The attempt time is over", 409); }
  // بنقبل إجابات لأسئلة الاختبار بخيارات موجودة بس
  const valid: Record<string, string> = {};
  for (const q of a.quiz.questions) { const v = b.answers[q.id]; if (v !== undefined && (q.options as any[]).some((o) => o.id === v)) valid[q.id] = v; }
  await prisma.quizAttempt.update({ where: { id: a.id }, data: { answers: { ...(a.answers as object), ...valid } } });
  res.json({ ok: true, saved: Object.keys(valid).length });
}));

function resultOf(a: any, now = new Date()) {
  const q = a.quiz;
  const reveal = q.showAnswers === "after_submit" || (q.showAnswers === "after_close" && (!q.closesAt || now > q.closesAt));
  return {
    attemptId: a.id, attempt: a.attempt, status: a.status, submittedAt: a.submittedAt, score: dec(a.score), maxScore: dec(a.maxScore),
    ...(reveal ? { review: q.questions.map((x: any) => ({ id: x.id, text: x.text, options: x.options, correct: x.correct, yourAnswer: (a.answers as any)[x.id] ?? null, points: dec(x.points), earned: (a.answers as any)[x.id] === x.correct ? dec(x.points) : "0.00" })) } : { reviewAvailable: false }),
  };
}

quizzesRouter.post("/attempts/:id/submit", wrap(async (req, res) => {
  const a = await myAttempt(req, req.params.id);
  const body = z.object({ answers: z.record(z.string(), z.string().max(50)).optional() }).parse(req.body ?? {});
  const now = new Date();
  if (a.status !== "in_progress") return res.json({ ok: true, replay: true, result: resultOf(a, now) });
  const expired = !!a.deadlineAt && now.getTime() > a.deadlineAt.getTime() + GRACE_MS;
  if (body.answers && !expired) {
    const valid: Record<string, string> = {};
    for (const q of a.quiz.questions) { const v = body.answers[q.id]; if (v !== undefined && (q.options as any[]).some((o) => o.id === v)) valid[q.id] = v; }
    await prisma.quizAttempt.update({ where: { id: a.id }, data: { answers: { ...(a.answers as object), ...valid } } });
  }
  const done = await finalizeAttempt(a.id, expired ? "expired" : "submitted", expired ? a.deadlineAt! : now);
  const full = await myAttempt(req, done.id);
  await audit(req, { action: "quiz_attempt.submitted", targetType: "QuizAttempt", targetId: a.id, meta: { status: done.status } });
  res.json({ ok: true, replay: false, result: resultOf(full, now) });
}));

quizzesRouter.get("/attempts/:id", wrap(async (req, res) => {
  let a = await myAttempt(req, req.params.id);
  const now = new Date();
  if (a.status === "in_progress" && a.deadlineAt && now.getTime() > a.deadlineAt.getTime() + GRACE_MS) { await finalizeAttempt(a.id, "expired", a.deadlineAt); a = await myAttempt(req, a.id); }
  if (a.status === "in_progress") return res.json({ attemptId: a.id, attempt: a.attempt, status: a.status, startedAt: a.startedAt, deadlineAt: a.deadlineAt, answers: a.answers, questions: studentQuestions(a.quiz, a.seed) });
  res.json(resultOf(a, now));
}));

// ---------- نتائج الاختبار (المعلم) ----------
quizzesRouter.get("/quizzes/:id/results", wrap(async (req, res) => {
  const { quiz } = await quizOf(req, req.params.id, ["editor", "grader"]);
  await finalizeExpiredAttempts();
  const attempts = await prisma.quizAttempt.findMany({ where: { quizId: quiz.id, status: { not: "in_progress" } }, include: { student: { select: { id: true, name: true } } }, orderBy: [{ studentId: "asc" }, { attempt: "asc" }] });
  const best = new Map<string, (typeof attempts)[number]>();
  for (const a of attempts) { const cur = best.get(a.studentId); if (!cur || (a.score ?? new Prisma.Decimal(0)).gt(cur.score ?? new Prisma.Decimal(0))) best.set(a.studentId, a); }
  const scores = [...best.values()].map((a) => a.score ?? new Prisma.Decimal(0));
  const sum = scores.reduce((x, y) => x.add(y), new Prisma.Decimal(0));
  res.json({ quiz: { id: quiz.id, title: quiz.title, maxScore: total(quiz.questions).toFixed(2) }, students: [...best.values()].map((a) => ({ student: a.student, attempts: attempts.filter((x) => x.studentId === a.studentId).length, bestScore: dec(a.score), status: a.status })),
    stats: scores.length ? { count: scores.length, average: sum.div(scores.length).toFixed(2), min: Prisma.Decimal.min(...scores).toFixed(2), max: Prisma.Decimal.max(...scores).toFixed(2) } : null });
}));
