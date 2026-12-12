import { type Criterion, scoreRubric } from "../services/rubric";
import { assertNotFrozen } from "../services/finalGrades";
import { emitAssignmentGrades } from "../services/integration/events";
import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { t } from "@lms/shared";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError } from "../core/middleware";
import { dateOnly, listOf, paging } from "../core/paging";
import { similarityReport } from "../services/similarity";
import { cfg } from "../core/settingsRegistry";
import { emitCourseCompleted } from "../services/integration/events";
import { awardPoints } from "../services/rewards";
import { assertObjective } from "../services/mastery";
import { courseAccess, isStaff, need, visibleTo, type CourseCtx } from "../services/courseAccess";
import { notify } from "../services/notifications/engine";
import { sectionRecipients } from "../services/notifications/audience";

export const coursesRouter = Router();
coursesRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const nf = () => new HttpError(404, "not_found", "غير موجود", "Not found");
const bad = (code: string, ar: string, en: string, status = 400) => new HttpError(status, code, ar, en);
const http = z.string().url().max(2000).refine((u) => /^https?:\/\//i.test(u), "http/https only");
const dec = (n: Prisma.Decimal | null) => (n === null ? null : n.toFixed(2));

// ---------- مقرراتي ----------
coursesRouter.get("/", wrap(async (req, res) => {
  const u = req.user; const { take, skip } = paging(req, 100);
  let where: Prisma.SectionWhereInput;
  if (u.kind === "student") where = { orgId: u.orgId, enrollments: { some: { studentId: u.id, status: "active" } } };
  else if (u.kind === "guardian") where = { orgId: u.orgId, enrollments: { some: { status: "active", student: { guardians: { some: { guardianId: u.id } } } } } };
  else where = { orgId: u.orgId, OR: [{ staff: { some: { userId: u.id } } }, { parent: { staff: { some: { userId: u.id } } } }] };
  const [rows, total] = await Promise.all([
    prisma.section.findMany({ where, include: { course: { select: { code: true, name: true } }, term: { select: { name: true } } }, orderBy: [{ courseId: "asc" }, { name: "asc" }], take, skip }),
    prisma.section.count({ where }),
  ]);
  res.json(listOf(rows.map((s) => ({ id: s.id, name: s.name, kind: s.kind, course: s.course, term: s.term.name })), total));
}));

// ---------- نظرة عامة على المقرر ----------
async function lessonsView(ctx: CourseCtx, userId: string) {
  const now = new Date();
  const mods = await prisma.courseModule.findMany({ where: { sectionId: ctx.section.id }, orderBy: { position: "asc" }, include: { lessons: { orderBy: { position: "asc" } } } });
  const done = ctx.role === "student" ? new Set((await prisma.lessonProgress.findMany({ where: { studentId: userId, lesson: { sectionId: ctx.section.id } }, select: { lessonId: true } })).map((p) => p.lessonId)) : null;
  return mods.filter((m) => visibleTo(ctx, m.publishedAt, now)).map((m) => ({
    id: m.id, title: m.title, position: m.position, published: !!m.publishedAt,
    lessons: m.lessons.filter((l) => visibleTo(ctx, l.publishedAt, now)).map((l) => ({ id: l.id, title: l.title, kind: l.kind, body: l.body, url: l.url, fileId: l.fileId, position: l.position, published: !!l.publishedAt, ...(done ? { completed: done.has(l.id) } : {}) })),
  }));
}

coursesRouter.get("/:sectionId", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId);
  const [course, term] = await Promise.all([prisma.course.findUniqueOrThrow({ where: { id: ctx.section.courseId } }), prisma.term.findUniqueOrThrow({ where: { id: ctx.section.termId } })]);
  const modules = await lessonsView(ctx, req.user.id);
  const total = modules.reduce((a, m) => a + m.lessons.length, 0);
  const completed = modules.reduce((a, m) => a + m.lessons.filter((l: any) => l.completed).length, 0);
  res.json({ id: ctx.section.id, name: ctx.section.name, kind: ctx.section.kind, role: ctx.role, course: { code: course.code, name: course.name, creditHours: course.creditHours }, term: term.name, modules, progress: ctx.role === "student" ? { total, completed } : undefined });
}));

// ---------- الوحدات والدروس (المحرر) ----------
const pub = (publish: boolean | undefined, cur: Date | null) => (publish === undefined ? undefined : publish ? cur ?? new Date() : null);

coursesRouter.post("/:sectionId/modules", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  const b = z.object({ title: z.string().min(1).max(150), position: z.number().int().min(0).optional(), publish: z.boolean().default(false) }).parse(req.body);
  const pos = b.position ?? ((await prisma.courseModule.aggregate({ where: { sectionId: ctx.section.id }, _max: { position: true } }))._max.position ?? -1) + 1;
  const m = await prisma.courseModule.create({ data: { orgId: ctx.section.orgId, sectionId: ctx.section.id, title: b.title, position: pos, publishedAt: b.publish ? new Date() : null } });
  res.status(201).json({ id: m.id, title: m.title, position: m.position, published: !!m.publishedAt });
}));

async function moduleOf(req: any, id: string) {
  const m = await prisma.courseModule.findFirst({ where: { id, orgId: req.user.orgId } });
  if (!m) throw nf();
  const ctx = await courseAccess(req, m.sectionId); need(ctx, ["editor"], req);
  return { m, ctx };
}
coursesRouter.patch("/modules/:id", wrap(async (req, res) => {
  const { m } = await moduleOf(req, req.params.id);
  const b = z.object({ title: z.string().min(1).max(150).optional(), position: z.number().int().min(0).optional(), publish: z.boolean().optional() }).parse(req.body);
  await prisma.courseModule.update({ where: { id: m.id }, data: { title: b.title, position: b.position, publishedAt: pub(b.publish, m.publishedAt) } });
  res.json({ ok: true });
}));
coursesRouter.delete("/modules/:id", wrap(async (req, res) => {
  const { m } = await moduleOf(req, req.params.id);
  await prisma.courseModule.delete({ where: { id: m.id } });
  res.json({ ok: true });
}));

const lessonBody = z.object({
  title: z.string().min(1).max(200), kind: z.enum(["text", "file", "video", "link"]),
  body: z.string().max(50000).optional(), url: http.optional(), fileId: z.string().optional(), publish: z.boolean().default(false), objectiveId: z.string().nullable().optional(),
});
async function checkLesson(req: any, ctx: CourseCtx, b: z.infer<typeof lessonBody>) {
  if (b.kind === "text" && !b.body?.trim()) throw bad("body_required", "نص الدرس مطلوب", "Lesson text is required");
  if (b.kind === "link" && !b.url) throw bad("url_required", "الرابط مطلوب", "Link is required");
  if ((b.kind === "file" || b.kind === "video")) {
    if (!b.fileId) throw bad("file_required", "الملف مطلوب", "File is required");
    const f = await prisma.fileObject.findFirst({ where: { id: b.fileId, orgId: req.user.orgId, schoolId: ctx.section.schoolId, purpose: "lesson" } });
    if (!f) throw bad("file_not_found", "الملف غير موجود", "File not found");
    if (b.kind === "video" && !f.mime.startsWith("video/")) throw bad("not_a_video", "الملف ليس فيديو", "File is not a video");
  }
}
coursesRouter.post("/modules/:id/lessons", wrap(async (req, res) => {
  const { m, ctx } = await moduleOf(req, req.params.id);
  const b = lessonBody.parse(req.body);
  await checkLesson(req, ctx, b);
  await assertObjective(ctx.section, b.objectiveId);
  const pos = ((await prisma.lesson.aggregate({ where: { moduleId: m.id }, _max: { position: true } }))._max.position ?? -1) + 1;
  const l = await prisma.lesson.create({ data: { orgId: m.orgId, sectionId: m.sectionId, moduleId: m.id, title: b.title, kind: b.kind, body: b.kind === "text" ? b.body : null, url: b.kind === "link" ? b.url : null, fileId: b.kind === "file" || b.kind === "video" ? b.fileId : null, objectiveId: b.objectiveId ?? null, position: pos, publishedAt: b.publish ? new Date() : null } });
  res.status(201).json({ id: l.id });
}));
async function lessonOf(req: any, id: string, roles: ("editor" | "student")[]) {
  const l = await prisma.lesson.findFirst({ where: { id, orgId: req.user.orgId } });
  if (!l) throw nf();
  const ctx = await courseAccess(req, l.sectionId); need(ctx, roles, req);
  return { l, ctx };
}
coursesRouter.patch("/lessons/:id", wrap(async (req, res) => {
  const { l, ctx } = await lessonOf(req, req.params.id, ["editor"]);
  const b = lessonBody.partial().parse(req.body);
  const merged = lessonBody.parse({ title: l.title, kind: l.kind, body: l.body ?? undefined, url: l.url ?? undefined, fileId: l.fileId ?? undefined, publish: !!l.publishedAt, ...b });
  await checkLesson(req, ctx, merged);
  await assertObjective(ctx.section, b.objectiveId);
  await prisma.lesson.update({ where: { id: l.id }, data: { title: merged.title, kind: merged.kind, body: merged.kind === "text" ? merged.body : null, url: merged.kind === "link" ? merged.url : null, fileId: ["file", "video"].includes(merged.kind) ? merged.fileId : null, objectiveId: b.objectiveId, publishedAt: pub(b.publish, l.publishedAt) } });
  res.json({ ok: true });
}));
coursesRouter.delete("/lessons/:id", wrap(async (req, res) => {
  const { l } = await lessonOf(req, req.params.id, ["editor"]);
  await prisma.lesson.delete({ where: { id: l.id } });
  res.json({ ok: true });
}));
// إكمال الدرس (الطالب): بيتحسب جوه تقدمه، ومبيتعملش لدرس غير منشور
coursesRouter.post("/lessons/:id/complete", wrap(async (req, res) => {
  const { l, ctx } = await lessonOf(req, req.params.id, ["student"]);
  if (!visibleTo(ctx, l.publishedAt)) throw nf();
  const done = z.object({ done: z.boolean() }).parse(req.body).done;
  if (done) {
    await prisma.lessonProgress.upsert({ where: { lessonId_studentId: { lessonId: l.id, studentId: req.user.id } }, update: {}, create: { lessonId: l.id, studentId: req.user.id } });
    await awardPoints({ orgId: req.user.orgId, studentId: req.user.id, sectionId: ctx.section.id, kind: "lesson", refId: l.id });
    // لو الدرجات النهائية اتثبّتت قبل كده وده آخر درس: نبلّغ SMS بإكمال المقرر (مرة واحدة)
    try {
      const secs = await prisma.section.findMany({ where: { orgId: req.user.orgId, OR: [{ id: ctx.section.id }, { parentId: ctx.section.id }], enrollments: { some: { studentId: req.user.id, status: "active" } }, finalGrades: { some: { studentId: req.user.id } } } });
      for (const sec of secs) await emitCourseCompleted(req.user.orgId, sec, [req.user.id]);
    } catch (e) { console.error("[integration] course completed", e); }
  }
  else await prisma.lessonProgress.deleteMany({ where: { lessonId: l.id, studentId: req.user.id } });
  res.json({ ok: true });
}));

// ---------- التكليفات ----------
const asg = z.object({
  title: z.string().min(2).max(200), instructions: z.string().max(20000).optional(), dueAt: z.string().datetime().nullable().optional(),
  maxPoints: z.number().positive().max(10000), submissionType: z.enum(["text", "file", "both"]).default("both"),
  allowLate: z.boolean().default(true), latePenaltyPercent: z.number().int().min(0).max(100).default(0), allowResubmit: z.boolean().default(false), publish: z.boolean().default(false),
  objectiveId: z.string().nullable().optional(), groupMode: z.boolean().default(false),
});

async function notifyAssignment(orgId: string, sectionId: string, a: { title: string; dueAt: Date | null }) {
  const to = await sectionRecipients(orgId, sectionId, "both");
  if (!to.length) return;
  await notify({ orgId, recipients: to, type: "assignment.published", category: "academic", title: "تكليف جديد", body: `${a.title}${a.dueAt ? ` (آخر موعد ${a.dueAt.toISOString().slice(0, 10)})` : ""}`, data: { sectionId } });
}

coursesRouter.post("/:sectionId/assignments", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  const b = asg.parse(req.body);
  await assertObjective(ctx.section, b.objectiveId);
  const a = await prisma.assignment.create({ data: { orgId: ctx.section.orgId, sectionId: ctx.section.id, title: b.title, instructions: b.instructions, dueAt: b.dueAt ? new Date(b.dueAt) : null, maxPoints: new Prisma.Decimal(b.maxPoints), submissionType: b.submissionType, allowLate: b.allowLate, latePenaltyPercent: b.latePenaltyPercent, allowResubmit: b.allowResubmit, objectiveId: b.objectiveId ?? null, groupMode: b.groupMode, publishedAt: b.publish ? new Date() : null, createdBy: req.user.id } });
  if (b.publish) await notifyAssignment(a.orgId, a.sectionId, a);
  await audit(req, { action: "assignment.created", schoolId: ctx.section.schoolId, targetType: "Assignment", targetId: a.id });
  res.status(201).json({ id: a.id });
}));

const asgOut = (a: any, extra: object = {}) => ({ id: a.id, title: a.title, instructions: a.instructions, dueAt: a.dueAt, maxPoints: dec(a.maxPoints), submissionType: a.submissionType, allowLate: a.allowLate, latePenaltyPercent: a.latePenaltyPercent, allowResubmit: a.allowResubmit, published: !!a.publishedAt, ...extra });

coursesRouter.get("/:sectionId/assignments", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId);
  const list = await prisma.assignment.findMany({ where: { sectionId: ctx.section.id, ...(isStaff(ctx) ? {} : { publishedAt: { lte: new Date() } }) }, orderBy: [{ dueAt: "asc" }, { createdAt: "asc" }] });
  if (ctx.role === "student") {
    const subs = await prisma.submission.findMany({ where: { studentId: req.user.id, assignmentId: { in: list.map((a) => a.id) } }, orderBy: { attempt: "desc" } });
    const latest = new Map<string, (typeof subs)[number]>(); for (const s of subs) if (!latest.has(s.assignmentId)) latest.set(s.assignmentId, s);
    return res.json(listOf(list.map((a) => { const s = latest.get(a.id); return asgOut(a, { mySubmission: s ? { attempt: s.attempt, submittedAt: s.submittedAt, late: s.late, graded: !!s.returnedAt, score: s.returnedAt ? dec(s.score) : null } : null }); })));
  }
  if (isStaff(ctx)) {
    const counts = await prisma.submission.groupBy({ by: ["assignmentId"], where: { assignmentId: { in: list.map((a) => a.id) } }, _count: { studentId: true } });
    const c = new Map(counts.map((x) => [x.assignmentId, x._count.studentId]));
    return res.json(listOf(list.map((a) => asgOut(a, { submissionCount: c.get(a.id) ?? 0 }))));
  }
  res.json(listOf(list.map((a) => asgOut(a))));
}));

async function assignmentOf(req: any, id: string, roles: ("editor" | "grader" | "student" | "guardian")[]) {
  const a = await prisma.assignment.findFirst({ where: { id, orgId: req.user.orgId } });
  if (!a) throw nf();
  const ctx = await courseAccess(req, a.sectionId); need(ctx, roles, req);
  if (!visibleTo(ctx, a.publishedAt)) throw nf();
  return { a, ctx };
}

coursesRouter.patch("/assignments/:id", wrap(async (req, res) => {
  const { a, ctx } = await assignmentOf(req, req.params.id, ["editor"]);
  const b = asg.partial().parse(req.body);
  await assertObjective(await prisma.section.findUniqueOrThrow({ where: { id: a.sectionId } }), b.objectiveId);
  const wasPublished = !!a.publishedAt;
  await prisma.assignment.update({ where: { id: a.id }, data: { title: b.title, instructions: b.instructions, dueAt: b.dueAt === undefined ? undefined : b.dueAt ? new Date(b.dueAt) : null, maxPoints: b.maxPoints === undefined ? undefined : new Prisma.Decimal(b.maxPoints), submissionType: b.submissionType, allowLate: b.allowLate, latePenaltyPercent: b.latePenaltyPercent, allowResubmit: b.allowResubmit, objectiveId: b.objectiveId, groupMode: b.groupMode, publishedAt: pub(b.publish, a.publishedAt) } });
  if (b.publish && !wasPublished) await notifyAssignment(a.orgId, a.sectionId, { title: b.title ?? a.title, dueAt: a.dueAt });
  void ctx;
  res.json({ ok: true });
}));

// ---------- التسليم (الطالب) ----------
const submitBody = z.object({ text: z.string().max(50000).optional(), fileIds: z.array(z.string()).max(10).default([]) });
coursesRouter.post("/assignments/:id/submit", wrap(async (req, res) => {
  const { a, ctx } = await assignmentOf(req, req.params.id, ["student"]);
  const b = submitBody.parse(req.body);
  const hasText = !!b.text?.trim(), hasFiles = b.fileIds.length > 0;
  if (!hasText && !hasFiles) throw bad("empty_submission", "التسليم فاضي", "Empty submission");
  if (a.submissionType === "text" && hasFiles) throw bad("files_not_allowed", "هذا التكليف نصي فقط", "This assignment accepts text only");
  if (a.submissionType === "file" && hasText) throw bad("text_not_allowed", "هذا التكليف ملفات فقط", "This assignment accepts files only");
  const now = new Date();
  const late = !!a.dueAt && now > a.dueAt;
  if (late && !a.allowLate) throw bad("submission_closed", "انتهى موعد التسليم", "The deadline has passed", 409);
  // الملفات لازم تكون مرفوعة من الطالب نفسه لهذه المدرسة بغرض تسليم
  if (hasFiles) {
    const files = await prisma.fileObject.count({ where: { id: { in: b.fileIds }, createdBy: req.user.id, orgId: req.user.orgId, schoolId: ctx.section.schoolId, purpose: "submission" } });
    if (files !== new Set(b.fileIds).size) throw bad("file_not_found", "ملف غير موجود", "File not found");
  }
  // التكليف الجماعي: التسليم بينسخ لكل أعضاء المجموعة، والتصحيح بعدها فردي لكل عضو
  let writers = [req.user.id]; let groupId: string | null = null;
  if (a.groupMode) {
    const mem = await prisma.groupMember.findFirst({ where: { sectionId: ctx.section.id, studentId: req.user.id } });
    if (!mem) throw bad("no_group", "لست في مجموعة لهذا التكليف", "You are not in a group", 409);
    groupId = mem.groupId;
    writers = (await prisma.groupMember.findMany({ where: { groupId } })).map((m) => m.studentId);
  }
  // آخر محاولة + رقم المحاولة بيتحسبوا في transaction عشان تسليمين متزامنين ميعملوش نفس الرقم
  const out = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM assignments WHERE id = ${a.id} FOR UPDATE`;
    let mine = null as Awaited<ReturnType<typeof tx.submission.create>> | null;
    for (const sid of writers) {
      const prev = await tx.submission.findFirst({ where: { assignmentId: a.id, studentId: sid }, orderBy: { attempt: "desc" } });
      if (prev && !a.allowResubmit) throw bad("already_submitted", "تم التسليم من قبل", "Already submitted", 409);
      const row = await tx.submission.create({ data: { orgId: a.orgId, assignmentId: a.id, studentId: sid, attempt: (prev?.attempt ?? 0) + 1, text: hasText ? b.text : null, fileIds: [...new Set(b.fileIds)], submittedAt: now, late, groupId, submittedBy: groupId ? req.user.id : null } });
      if (sid === req.user.id) mine = row;
    }
    return mine!;
  });
  await audit(req, { action: "submission.created", schoolId: ctx.section.schoolId, targetType: "Submission", targetId: out.id });
  await awardPoints({ orgId: req.user.orgId, studentId: req.user.id, sectionId: ctx.section.id, kind: "submission", refId: a.id, late });
  res.status(201).json({ id: out.id, attempt: out.attempt, late: out.late, submittedAt: out.submittedAt });
}));

// تسليمي أنا (الدرجة والتعليق بعد ما المعلم يسلّمها بس)
coursesRouter.get("/assignments/:id/mine", wrap(async (req, res) => {
  const { a } = await assignmentOf(req, req.params.id, ["student"]);
  const subs = await prisma.submission.findMany({ where: { assignmentId: a.id, studentId: req.user.id }, orderBy: { attempt: "desc" } });
  res.json({ assignment: asgOut(a), submissions: subs.map((s) => ({ id: s.id, attempt: s.attempt, text: s.text, fileIds: s.fileIds, submittedAt: s.submittedAt, late: s.late, ...(s.returnedAt ? { score: dec(s.score), feedback: s.feedback, returnedAt: s.returnedAt, rubricScores: s.rubricScores, feedbackAudioId: s.feedbackAudioId } : {}) })) });
}));

// ---------- التصحيح (المعلم/المعيد) ----------
// إشارة التشابه بين تسليمات الطلاب (نصية فقط). المعلم يراجع بنفسه، والنتيجة مش حكم.
// المعيد بيشوف طلاب سكشنه بس، وماينفعش يشوف اسم طالب من برّه نطاقه.
coursesRouter.get("/assignments/:id/similarity", wrap(async (req, res) => {
  const { a, ctx } = await assignmentOf(req, req.params.id, ["editor", "grader"]);
  const subs = await prisma.submission.findMany({ where: { assignmentId: a.id }, orderBy: [{ studentId: "asc" }, { attempt: "desc" }] });
  const latest = new Map<string, (typeof subs)[number]>(); for (const s of subs) if (!latest.has(s.studentId)) latest.set(s.studentId, s);
  const rep = similarityReport([...latest.values()].map((s) => ({ id: s.id, studentId: s.studentId, text: s.text })));
  let allowed: Set<string> | null = null;
  if (ctx.role === "grader") {
    const mine = new Set((await prisma.sectionStaff.findMany({ where: { userId: req.user.id }, select: { sectionId: true } })).map((m) => m.sectionId));
    const en = await prisma.enrollment.findMany({ where: { status: "active", sectionId: { in: [...mine] }, section: { OR: [{ id: ctx.section.id }, { parentId: ctx.section.id }] } }, select: { studentId: true } });
    allowed = new Set(en.map((e) => e.studentId));
  }
  const flag = await cfg("similarity.flagPercent");
  const names = new Map((await prisma.user.findMany({ where: { id: { in: rep.flatMap((r) => [r.studentId, r.otherStudentId ?? ""]) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const items = rep.filter((r) => !allowed || allowed.has(r.studentId)).map((r) => ({
    submissionId: r.submissionId, student: { id: r.studentId, name: names.get(r.studentId) ?? "" }, checked: r.checked, percent: r.percent, flagged: r.percent >= flag,
    // اسم الطالب المشابه بيظهر للمعلم المسؤول، وللمعيد بس لو من نطاقه
    similarTo: r.otherStudentId && (!allowed || allowed.has(r.otherStudentId)) ? { id: r.otherStudentId, name: names.get(r.otherStudentId) ?? "" } : null,
  }));
  res.json({ threshold: flag, items });
}));

coursesRouter.get("/assignments/:id/submissions", wrap(async (req, res) => {
  const { a, ctx } = await assignmentOf(req, req.params.id, ["editor", "grader"]);
  const subs = await prisma.submission.findMany({ where: { assignmentId: a.id }, orderBy: [{ studentId: "asc" }, { attempt: "desc" }], include: { student: { select: { id: true, name: true } } } });
  const latest = new Map<string, (typeof subs)[number]>(); for (const s of subs) if (!latest.has(s.studentId)) latest.set(s.studentId, s);
  // المعيد بيصحّح طلاب سكشنه بس
  let studentIds = (await prisma.enrollment.findMany({ where: { status: "active", section: { OR: [{ id: ctx.section.id }, { parentId: ctx.section.id }] } }, select: { studentId: true, section: { select: { id: true } } } }));
  if (ctx.role === "grader") {
    const mine = await prisma.sectionStaff.findMany({ where: { userId: req.user.id }, select: { sectionId: true } });
    const mineIds = new Set(mine.map((m) => m.sectionId));
    studentIds = studentIds.filter((e) => mineIds.has(e.section.id));
  }
  const allowed = new Set(studentIds.map((e) => e.studentId));
  const rows = [...latest.values()].filter((s) => allowed.has(s.studentId));
  const names = new Map((await prisma.user.findMany({ where: { id: { in: [...allowed] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  res.json({
    assignment: asgOut(a),
    submissions: rows.map((s) => ({ id: s.id, student: s.student, attempt: s.attempt, text: s.text, fileIds: s.fileIds, submittedAt: s.submittedAt, late: s.late, score: dec(s.score), rawScore: dec(s.rawScore), feedback: s.feedback, rubricScores: s.rubricScores, feedbackAudioId: s.feedbackAudioId, graded: !!s.gradedAt, returned: !!s.returnedAt })),
    missing: [...allowed].filter((id) => !latest.has(id)).map((id) => ({ id, name: names.get(id) })),
  });
}));

coursesRouter.post("/submissions/:id/grade", wrap(async (req, res) => {
  const sub = await prisma.submission.findFirst({ where: { id: req.params.id, orgId: req.user.orgId }, include: { assignment: true } });
  if (!sub) throw nf();
  const ctx = await courseAccess(req, sub.assignment.sectionId); need(ctx, ["editor", "grader"], req); await assertNotFrozen(sub.assignment.sectionId);
  const b = z.object({
    score: z.number().min(0).optional(), feedback: z.string().max(5000).optional(), returnToStudent: z.boolean().default(false),
    rubric: z.array(z.object({ criterionId: z.string(), levelIndex: z.number().int().min(0).max(7), comment: z.string().max(1000).optional() })).max(20).optional(),
    audioFileId: z.string().optional(),
  }).refine((v) => v.score !== undefined || v.rubric !== undefined, { message: "score_or_rubric_required" }).parse(req.body);
  const max = sub.assignment.maxPoints;
  // التصحيح بالرُبريك: الدرجة بتتحسب من المستويات المختارة
  let rubricScores: object | undefined, rubricScore: Prisma.Decimal | undefined;
  if (b.rubric) {
    const r = await prisma.rubric.findUnique({ where: { assignmentId: sub.assignmentId } });
    if (!r) throw bad("no_rubric", "التكليف ليس له رُبريك", "This assignment has no rubric");
    const out = scoreRubric(r.criteria as unknown as Criterion[], b.rubric, max);
    if ("error" in out) throw bad(out.error, "اختيارات الرُبريك غير صالحة", "Invalid rubric selections");
    rubricScores = out.scores; rubricScore = out.score;
  }
  if (b.audioFileId) {
    const f = await prisma.fileObject.findFirst({ where: { id: b.audioFileId, orgId: req.user.orgId, purpose: "feedback", createdBy: req.user.id }, select: { id: true } });
    if (!f) throw bad("bad_audio", "التعليق الصوتي غير صالح", "Invalid audio feedback");
  }
  const given = rubricScore ?? new Prisma.Decimal(b.score!);
  if (given.gt(max)) throw bad("score_exceeds_max", `الدرجة أكبر من ${max.toFixed(2)}`, `Score exceeds ${max.toFixed(2)}`);
  // المعيد يصحّح تسليمات سكشنه بس
  if (ctx.role === "grader") {
    const en = await prisma.enrollment.findFirst({ where: { studentId: sub.studentId, status: "active", section: { staff: { some: { userId: req.user.id } } } } });
    if (!en) throw nf();
  }
  const raw = given;
  const pen = sub.late ? sub.assignment.latePenaltyPercent : 0;
  const final = raw.mul(100 - pen).div(100).toDecimalPlaces(2);
  const now = new Date();
  await prisma.submission.update({ where: { id: sub.id }, data: { rawScore: raw, score: final, feedback: b.feedback ?? null, ...(rubricScores ? { rubricScores } : {}), ...(b.audioFileId ? { feedbackAudioId: b.audioFileId } : {}), gradedBy: req.user.id, gradedAt: now, returnedAt: b.returnToStudent ? now : sub.returnedAt } });
  await audit(req, { action: "submission.graded", schoolId: ctx.section.schoolId, targetType: "Submission", targetId: sub.id, meta: { score: final.toFixed(2), late: sub.late, returned: b.returnToStudent } });
  if (b.returnToStudent && !sub.returnedAt) {
    await emitAssignmentGrades(sub.orgId, ctx.section, sub.assignment, [{ id: sub.id, studentId: sub.studentId, score: final }], now).catch((e) => console.error("[integration] assignment grade", e));
    const to = await sectionRecipients(sub.orgId, ctx.section.id, "both", [sub.studentId]);
    if (to.length) await notify({ orgId: sub.orgId, recipients: to, type: "submission.graded", category: "academic", title: "تم تصحيح التكليف", body: sub.assignment.title, data: { sectionId: ctx.section.id } });
  }
  res.json({ ok: true, result: { score: final.toFixed(2), rawScore: raw.toFixed(2), latePenaltyPercent: pen } });
}));

// تسليم كل الدرجات المصححة للطلاب دفعة واحدة
coursesRouter.post("/assignments/:id/return", wrap(async (req, res) => {
  const { a, ctx } = await assignmentOf(req, req.params.id, ["editor"]); await assertNotFrozen(a.sectionId);
  const subs = await prisma.submission.findMany({ where: { assignmentId: a.id, gradedAt: { not: null }, returnedAt: null }, select: { id: true, studentId: true, score: true } });
  const now = new Date();
  await prisma.submission.updateMany({ where: { id: { in: subs.map((s) => s.id) } }, data: { returnedAt: now } });
  await emitAssignmentGrades(a.orgId, ctx.section, a, subs, now).catch((e) => console.error("[integration] assignment grades", e));
  const to = subs.length ? await sectionRecipients(a.orgId, ctx.section.id, "both", subs.map((s) => s.studentId)) : [];
  if (to.length) await notify({ orgId: a.orgId, recipients: to, type: "submission.graded", category: "academic", title: "تم تصحيح التكليف", body: a.title, data: { sectionId: ctx.section.id } });
  res.json({ ok: true, result: { returned: subs.length } });
}));
void dateOnly; void t;
