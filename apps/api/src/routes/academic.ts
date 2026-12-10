import { Router } from "express";
import { z } from "zod";
import { t } from "@lms/shared";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { dateOnly, listOf, paging } from "../core/paging";
import { authUser, HttpError, requirePermission, resolveSchoolId, scopeSchoolIds } from "../core/middleware";

export const academicRouter = Router();
academicRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).transform((s) => new Date(s + "T00:00:00Z")).refine((d) => !isNaN(+d));
const forbid = (req: any) => new HttpError(403, "out_of_scope", "خارج نطاقك", "Out of scope");

async function inScope(req: any, schoolId: string) {
  if (!(await scopeSchoolIds(req)).includes(schoolId)) throw forbid(req);
}

// ---- السنوات والتيرمات (على مستوى المؤسسة) ----
academicRouter.get("/years", requirePermission("academic.view"), wrap(async (req, res) => {
  const years = await prisma.academicYear.findMany({ where: { orgId: req.user.orgId }, include: { terms: true }, orderBy: { startsOn: "desc" } });
  res.json(listOf(years.map((y) => ({ ...y, startsOn: dateOnly(y.startsOn), endsOn: dateOnly(y.endsOn), terms: y.terms.map((t) => ({ ...t, startsOn: dateOnly(t.startsOn), endsOn: dateOnly(t.endsOn) })) }))));
}));

academicRouter.post("/years", requirePermission("academic.manage"), wrap(async (req, res) => {
  if (req.user.schoolId) throw new HttpError(403, "organization_admin_only", "مدير مؤسسة فقط", "Organization admin only");
  const b = z.object({ name: z.string().min(2), startsOn: date, endsOn: date, isCurrent: z.boolean().default(false) }).parse(req.body);
  if (b.endsOn <= b.startsOn) throw new HttpError(400, "bad_request", "نهاية السنة قبل بدايتها", "End is before start");
  const y = await prisma.$transaction(async (tx) => {
    if (b.isCurrent) await tx.academicYear.updateMany({ where: { orgId: req.user.orgId }, data: { isCurrent: false } });
    return tx.academicYear.create({ data: { ...b, orgId: req.user.orgId } });
  });
  await audit(req, { action: "academic_year.created", targetType: "AcademicYear", targetId: y.id });
  res.status(201).json(y);
}));

academicRouter.post("/terms", requirePermission("academic.manage"), wrap(async (req, res) => {
  if (req.user.schoolId) throw new HttpError(403, "organization_admin_only", "مدير مؤسسة فقط", "Organization admin only");
  const b = z.object({ yearId: z.string(), name: z.string().min(1), startsOn: date, endsOn: date }).parse(req.body);
  const y = await prisma.academicYear.findFirst({ where: { id: b.yearId, orgId: req.user.orgId } });
  if (!y) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  if (b.endsOn <= b.startsOn || b.startsOn < y.startsOn || b.endsOn > y.endsOn)
    throw new HttpError(400, "bad_request", "الترم لازم يكون داخل السنة الدراسية", "Term must be inside the academic year");
  const term = await prisma.term.create({ data: { ...b, orgId: req.user.orgId } });
  res.status(201).json(term);
}));

// ---- الوحدات (مرحلة/صف أو كلية/قسم) ----
academicRouter.get("/units", requirePermission("academic.view"), wrap(async (req, res) => {
  const ids = await scopeSchoolIds(req);
  res.json(listOf(await prisma.unit.findMany({ where: { orgId: req.user.orgId, schoolId: { in: ids } }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] })));
}));

academicRouter.post("/units", requirePermission("academic.manage"), wrap(async (req, res) => {
  const b = z.object({ schoolId: z.string().optional(), parentId: z.string().nullable().optional(), kind: z.enum(["stage", "grade", "faculty", "department", "program", "level"]), name: z.string().min(1).max(120), code: z.string().max(30).optional(), sortOrder: z.number().int().optional() }).parse(req.body);
  const schoolId = await resolveSchoolId(req, b.schoolId);
  if (b.parentId) {
    const p = await prisma.unit.findFirst({ where: { id: b.parentId, orgId: req.user.orgId, schoolId } });
    if (!p) throw new HttpError(400, "bad_request", "الوحدة الأب غير موجودة", "Parent unit not found");
  }
  const dup = await prisma.unit.findFirst({ where: { schoolId, parentId: b.parentId ?? null, name: b.name } });
  if (dup) throw new HttpError(409, "already_exists", "الاسم مستخدم", "Name already used");
  const u = await prisma.unit.create({ data: { orgId: req.user.orgId, schoolId, parentId: b.parentId ?? null, kind: b.kind, name: b.name, code: b.code, sortOrder: b.sortOrder ?? 0 } });
  res.status(201).json(u);
}));

// ---- المقررات ----
academicRouter.get("/courses", requirePermission("academic.view"), wrap(async (req, res) => {
  const ids = await scopeSchoolIds(req);
  res.json(listOf(await prisma.course.findMany({ where: { orgId: req.user.orgId, schoolId: { in: ids } }, orderBy: { code: "asc" } })));
}));

academicRouter.post("/courses", requirePermission("academic.manage"), wrap(async (req, res) => {
  const b = z.object({ schoolId: z.string().optional(), unitId: z.string().nullable().optional(), code: z.string().min(1).max(30), name: z.string().min(2).max(160), creditHours: z.number().int().min(0).max(30).nullable().optional() }).parse(req.body);
  const schoolId = await resolveSchoolId(req, b.schoolId);
  if (b.unitId && !(await prisma.unit.findFirst({ where: { id: b.unitId, orgId: req.user.orgId, schoolId } }))) throw new HttpError(400, "bad_request", "الوحدة غير موجودة", "Unit not found");
  if (await prisma.course.findFirst({ where: { schoolId, code: b.code } })) throw new HttpError(409, "already_exists", "الكود مستخدم", "Code already used");
  res.status(201).json(await prisma.course.create({ data: { orgId: req.user.orgId, schoolId, unitId: b.unitId ?? null, code: b.code, name: b.name, creditHours: b.creditHours ?? null } }));
}));

// ---- الشعب ----
// المعلم بيشوف شعبه بس (وشعب المحاضرة الأم لو هو فيها)، والإدارة بتشوف كل نطاقها
academicRouter.get("/sections", requirePermission("academic.view"), wrap(async (req, res) => {
  const ids = await scopeSchoolIds(req);
  const manage = req.user.permissions.has("academic.manage");
  const where: any = { orgId: req.user.orgId, schoolId: { in: ids } };
  if (req.query.termId) where.termId = String(req.query.termId);
  if (req.query.courseId) where.courseId = String(req.query.courseId);
  if (!manage) where.OR = [{ staff: { some: { userId: req.user.id } } }, { parent: { staff: { some: { userId: req.user.id } } } }];
  const { take, skip } = paging(req, 100);
  const [rows, total] = await Promise.all([prisma.section.findMany({ where, include: { course: true, term: true, staff: { include: { user: { select: { id: true, name: true } } } }, _count: { select: { enrollments: true } } }, orderBy: [{ courseId: "asc" }, { name: "asc" }], take, skip }), prisma.section.count({ where })]);
  res.json(listOf(rows, total));
}));

academicRouter.post("/sections", requirePermission("academic.manage"), wrap(async (req, res) => {
  const b = z.object({ schoolId: z.string().optional(), termId: z.string(), courseId: z.string(), unitId: z.string().nullable().optional(), parentId: z.string().nullable().optional(), kind: z.enum(["class", "lecture", "tutorial", "lab"]).default("class"), name: z.string().min(1).max(80), capacity: z.number().int().positive().max(2000).nullable().optional() }).parse(req.body);
  const schoolId = await resolveSchoolId(req, b.schoolId);
  const [term, course, parent] = await Promise.all([
    prisma.term.findFirst({ where: { id: b.termId, orgId: req.user.orgId } }),
    prisma.course.findFirst({ where: { id: b.courseId, orgId: req.user.orgId, schoolId } }),
    b.parentId ? prisma.section.findFirst({ where: { id: b.parentId, orgId: req.user.orgId, schoolId } }) : Promise.resolve(null),
  ]);
  if (!term || !course) throw new HttpError(400, "bad_request", "الترم أو المقرر غير موجود", "Term or course not found");
  if (b.unitId && !(await prisma.unit.findFirst({ where: { id: b.unitId, orgId: req.user.orgId, schoolId } }))) throw new HttpError(400, "bad_request", "الوحدة غير موجودة", "Unit not found");
  if (b.parentId && (!parent || parent.courseId !== b.courseId || parent.termId !== b.termId)) throw new HttpError(400, "bad_request", "الشعبة الأم لازم تكون لنفس المقرر والترم", "Parent must be the same course and term");
  if (["tutorial", "lab"].includes(b.kind) && !b.parentId) throw new HttpError(400, "bad_request", "السكشن والمعمل يحتاجان شعبة أم", "Tutorial and lab need a parent section");
  if (await prisma.section.findFirst({ where: { courseId: b.courseId, termId: b.termId, name: b.name } })) throw new HttpError(409, "already_exists", "الشعبة موجودة", "Section exists");
  const s = await prisma.section.create({ data: { orgId: req.user.orgId, schoolId, termId: b.termId, courseId: b.courseId, unitId: b.unitId ?? null, parentId: b.parentId ?? null, kind: b.kind, name: b.name, capacity: b.capacity ?? null } });
  res.status(201).json(s);
}));

async function loadSection(req: any, id: string) {
  const s = await prisma.section.findFirst({ where: { id, orgId: req.user.orgId } });
  if (!s) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  await inScope(req, s.schoolId); // BOLA: الشعبة لازم جوه نطاق المستخدم
  return s;
}

academicRouter.post("/sections/:id/staff", requirePermission("academic.manage"), wrap(async (req, res) => {
  const s = await loadSection(req, req.params.id);
  const b = z.object({ userId: z.string(), role: z.enum(["teacher", "lecturer", "ta", "coordinator"]) }).parse(req.body);
  const u = await prisma.user.findFirst({ where: { id: b.userId, orgId: req.user.orgId, kind: { in: ["teacher", "staff"] }, OR: [{ schoolId: s.schoolId }, { schoolId: null }] } });
  if (!u) throw new HttpError(400, "bad_request", "المعلم غير موجود في هذا الفرع", "Teacher not in this branch");
  await prisma.sectionStaff.upsert({ where: { sectionId_userId_role: { sectionId: s.id, userId: u.id, role: b.role } }, update: {}, create: { sectionId: s.id, userId: u.id, role: b.role } });
  await audit(req, { action: "section.staff_added", schoolId: s.schoolId, targetType: "Section", targetId: s.id, meta: { userId: u.id, role: b.role } });
  res.status(201).json({ ok: true });
}));

academicRouter.post("/sections/:id/enroll", requirePermission("academic.manage"), wrap(async (req, res) => {
  const s = await loadSection(req, req.params.id);
  const b = z.object({ studentId: z.string() }).parse(req.body);
  const st = await prisma.studentProfile.findFirst({ where: { userId: b.studentId, orgId: req.user.orgId, schoolId: s.schoolId } });
  if (!st) throw new HttpError(400, "bad_request", "الطالب غير موجود في هذا الفرع", "Student not in this branch");
  // السعة بتتحسب داخل transaction عشان تسجيلين في نفس اللحظة ميعدّوش الحد
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM sections WHERE id = ${s.id} FOR UPDATE`;
    if (s.capacity) {
      const n = await tx.enrollment.count({ where: { sectionId: s.id, status: "active" } });
      if (n >= s.capacity) throw new HttpError(409, "section_full", "الشعبة اكتملت", "Section is full");
    }
    await tx.enrollment.upsert({ where: { sectionId_studentId: { sectionId: s.id, studentId: b.studentId } }, update: { status: "active" }, create: { orgId: s.orgId, schoolId: s.schoolId, sectionId: s.id, studentId: b.studentId } });
  });
  res.status(201).json({ ok: true });
}));

academicRouter.post("/sections/:id/drop", requirePermission("academic.manage"), wrap(async (req, res) => {
  const s = await loadSection(req, req.params.id);
  const b = z.object({ studentId: z.string() }).parse(req.body);
  const r = await prisma.enrollment.updateMany({ where: { sectionId: s.id, studentId: b.studentId, status: "active" }, data: { status: "dropped" } });
  if (!r.count) throw new HttpError(404, "not_enrolled", "غير مسجّل", "Not enrolled");
  res.json({ ok: true });
}));

// قوالب الصفوف (مصر/الخليج/مناهج): بتيجي من إعدادات المنصة (academic.presets) مش من الكود، والمالك هو اللي يحدّدها
academicRouter.get("/presets", requirePermission("academic.manage"), wrap(async (_req, res) => {
  const s = await prisma.platformSetting.findUnique({ where: { key: "academic.presets" } });
  res.json(s?.value ?? {});
}));

academicRouter.post("/units/from-preset", requirePermission("academic.manage"), wrap(async (req, res) => {
  const b = z.object({ schoolId: z.string().optional(), preset: z.string() }).parse(req.body);
  const schoolId = await resolveSchoolId(req, b.schoolId);
  const s = await prisma.platformSetting.findUnique({ where: { key: "academic.presets" } });
  const stages = (s?.value as Record<string, { stage: string; grades: string[] }[]> | undefined)?.[b.preset];
  if (!Array.isArray(stages)) throw new HttpError(404, "not_found", "القالب غير موجود", "Preset not found");
  let created = 0;
  await prisma.$transaction(async (tx) => {
    let order = 0;
    for (const st of stages) {
      let stage = await tx.unit.findFirst({ where: { schoolId, parentId: null, name: st.stage } });
      if (!stage) { stage = await tx.unit.create({ data: { orgId: req.user.orgId, schoolId, kind: "stage", name: st.stage, sortOrder: order++ } }); created++; }
      for (const g of st.grades) {
        if (!(await tx.unit.findFirst({ where: { schoolId, parentId: stage.id, name: g } }))) { await tx.unit.create({ data: { orgId: req.user.orgId, schoolId, parentId: stage.id, kind: "grade", name: g, sortOrder: order++ } }); created++; }
      }
    }
  });
  res.status(201).json({ created });
}));
