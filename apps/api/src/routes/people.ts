import { Router } from "express";
import { z } from "zod";
import { t } from "@lms/shared";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { decryptField } from "../core/crypto";
import { authUser, HttpError, requirePermission, scopeSchoolIds } from "../core/middleware";
import { toCsv } from "../core/tabular";
import { maskNationalId, studentWhere } from "../services/access";

export const peopleRouter = Router();
peopleRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const notFound = (req: any) => new HttpError(404, t("غير موجود", "Not found", req.locale));

// المعلم بيشوف طلاب شعبه بس. القائمة نفسها بتتسجّل في التدقيق (بيانات أطفال).
peopleRouter.get("/students", requirePermission("student.read"), wrap(async (req, res) => {
  const where = await studentWhere(req);
  if (!where) throw notFound(req);
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const page = Math.max(1, Number(req.query.page) || 1);
  const full: any = { ...where, ...(q ? { OR: [{ studentNo: { contains: q } }, { user: { name: { contains: q, mode: "insensitive" } } }] } : {}) };
  if (req.query.unitId) full.unitId = String(req.query.unitId);
  const [rows, total] = await Promise.all([
    prisma.studentProfile.findMany({ where: full, include: { user: { select: { id: true, name: true, email: true, status: true } }, unit: { select: { id: true, name: true } } }, orderBy: { studentNo: "asc" }, skip: (page - 1) * 50, take: 50 }),
    prisma.studentProfile.count({ where: full }),
  ]);
  await audit(req, { action: "student.list", meta: { count: rows.length, q: q || undefined } });
  res.json({ total, page, rows: rows.map((r) => ({ id: r.userId, studentNo: r.studentNo, name: r.user.name, email: r.user.email, status: r.status, unit: r.unit, accountStatus: r.user.status })) });
}));

peopleRouter.get("/students/export.csv", requirePermission("student.manage"), wrap(async (req, res) => {
  const where = await studentWhere(req);
  if (!where) throw notFound(req);
  const rows = await prisma.studentProfile.findMany({ where, include: { user: { select: { name: true, email: true } }, unit: { select: { name: true } } }, orderBy: { studentNo: "asc" } });
  await audit(req, { action: "student.export", meta: { count: rows.length } });
  res.setHeader("content-type", "text/csv; charset=utf-8").setHeader("content-disposition", 'attachment; filename="students.csv"');
  res.send(toCsv([["studentNo", "name", "email", "unit", "status"], ...rows.map((r) => [r.studentNo, r.user.name, r.user.email, r.unit?.name ?? "", r.status])]));
}));

peopleRouter.get("/students/:id", requirePermission("student.read"), wrap(async (req, res) => {
  const where = await studentWhere(req);
  if (!where) throw notFound(req);
  const p = await prisma.studentProfile.findFirst({ where: { AND: [where, { userId: req.params.id }] }, include: { user: { select: { id: true, name: true, email: true, phone: true } }, unit: true } });
  if (!p) throw notFound(req); // 404 مش 403 عشان ما نكشفش وجود الطالب
  const [guardians, enrollments] = await Promise.all([
    prisma.guardianLink.findMany({ where: { studentId: p.userId }, include: { guardian: { select: { id: true, name: true, email: true, phone: true } } } }),
    prisma.enrollment.findMany({ where: { studentId: p.userId, status: "active" }, include: { section: { include: { course: true, term: true } } } }),
  ]);
  const canSeeContacts = req.user.permissions.has("student.manage");
  await audit(req, { action: "student.view", schoolId: p.schoolId, targetType: "Student", targetId: p.userId });
  res.json({
    id: p.userId, studentNo: p.studentNo, name: p.user.name, email: p.user.email, status: p.status, gender: p.gender, birthDate: p.birthDate, unit: p.unit ? { id: p.unit.id, name: p.unit.name } : null,
    // الرقم القومي مقنّع دايمًا، وبيانات الاتصال بولي الأمر للإدارة بس
    nationalId: p.nationalIdEnc ? maskNationalId(decryptField(p.nationalIdEnc)) : null,
    guardians: guardians.map((g) => ({ id: g.guardian.id, name: g.guardian.name, relation: g.relation, isPrimary: g.isPrimary, ...(canSeeContacts ? { email: g.guardian.email, phone: g.guardian.phone } : {}) })),
    sections: enrollments.map((e) => ({ id: e.sectionId, name: e.section.name, kind: e.section.kind, course: e.section.course.name, courseCode: e.section.course.code, term: e.section.term.name })),
  });
}));

// حالة الطالب: تخرج / نقل / انسحاب. التسجيلات المفتوحة بتتقفل معاها.
peopleRouter.post("/students/:id/status", requirePermission("student.manage"), wrap(async (req, res) => {
  const where = await studentWhere(req);
  const b = z.object({ status: z.enum(["active", "graduated", "transferred", "withdrawn"]), reason: z.string().min(3).max(300) }).parse(req.body);
  const p = where ? await prisma.studentProfile.findFirst({ where: { AND: [where, { userId: req.params.id }] } }) : null;
  if (!p) throw notFound(req);
  await prisma.$transaction(async (tx) => {
    await tx.studentProfile.update({ where: { userId: p.userId }, data: { status: b.status } });
    if (b.status !== "active") {
      await tx.enrollment.updateMany({ where: { studentId: p.userId, status: "active" }, data: { status: b.status === "graduated" ? "completed" : "dropped" } });
      // الحساب بيتوقف مع النقل والانسحاب، والخريج بيفضل شايف سجله
      if (b.status !== "graduated") await tx.user.update({ where: { id: p.userId }, data: { status: "suspended" } });
    } else await tx.user.update({ where: { id: p.userId }, data: { status: "active" } });
  });
  if (b.status !== "active" && b.status !== "graduated") await prisma.refreshToken.updateMany({ where: { userId: p.userId, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(req, { action: "student.status", schoolId: p.schoolId, targetType: "Student", targetId: p.userId, meta: { status: b.status, reason: b.reason } });
  res.json({ ok: true });
}));

// ترقية جماعية آخر السنة: كل طلاب صف ينتقلوا لصف تاني (الاتنين لازم في نطاقك)
peopleRouter.post("/students/promote", requirePermission("student.manage"), wrap(async (req, res) => {
  const b = z.object({ fromUnitId: z.string(), toUnitId: z.string() }).parse(req.body);
  const ids = await scopeSchoolIds(req);
  const [from, to] = await Promise.all([
    prisma.unit.findFirst({ where: { id: b.fromUnitId, orgId: req.user.orgId, schoolId: { in: ids } } }),
    prisma.unit.findFirst({ where: { id: b.toUnitId, orgId: req.user.orgId, schoolId: { in: ids } } }),
  ]);
  if (!from || !to || from.schoolId !== to.schoolId) throw new HttpError(400, t("الصفان غير صالحين", "Invalid grades", req.locale));
  const r = await prisma.studentProfile.updateMany({ where: { orgId: req.user.orgId, schoolId: from.schoolId, unitId: from.id, status: "active" }, data: { unitId: to.id } });
  await audit(req, { action: "student.promote", schoolId: from.schoolId, targetType: "Unit", targetId: from.id, meta: { to: to.id, count: r.count } });
  res.json({ promoted: r.count });
}));

// ---- الموافقة (ولي أمر ↔ طالب). تسجيل موافقة ورقية بواسطة الإدارة ----
peopleRouter.post("/students/:id/consent", requirePermission("consent.manage"), wrap(async (req, res) => {
  const where = await studentWhere(req);
  const b = z.object({ guardianId: z.string(), kind: z.enum(["data_processing", "media", "communications"]), granted: z.boolean() }).parse(req.body);
  const p = where ? await prisma.studentProfile.findFirst({ where: { AND: [where, { userId: req.params.id }] } }) : null;
  const link = p && (await prisma.guardianLink.findUnique({ where: { guardianId_studentId: { guardianId: b.guardianId, studentId: p.userId } } }));
  if (!p || !link) throw notFound(req);
  await setConsent(req, p.orgId, b.guardianId, p.userId, b.kind, b.granted, "paper");
  res.json({ ok: true });
}));

export async function setConsent(req: any, orgId: string, guardianId: string, studentId: string, kind: string, granted: boolean, via: string) {
  // نص الموافقة لسه ما اتراجعش قانونيًا، فالنسخة بتتسجّل «unreviewed» لحد ما المالك يحدد النسخة المعتمدة
  const v = await prisma.platformSetting.findUnique({ where: { key: "consent.version" } });
  const version = typeof v?.value === "string" ? v.value : "unreviewed";
  await prisma.$transaction(async (tx) => {
    await tx.consent.updateMany({ where: { orgId, guardianId, studentId, kind, withdrawnAt: null }, data: { withdrawnAt: new Date() } });
    if (granted) await tx.consent.create({ data: { orgId, guardianId, studentId, kind, version, ip: req.ip } });
  });
  await audit(req, { action: granted ? "consent.grant" : "consent.withdraw", orgId, targetType: "Student", targetId: studentId, meta: { guardianId, kind, version, via } });
}
