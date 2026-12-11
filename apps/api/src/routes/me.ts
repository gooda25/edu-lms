import { Router } from "express";
import { z } from "zod";
import { t } from "@lms/shared";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError } from "../core/middleware";
import { listOf } from "../core/paging";
import { studentSummary } from "../services/summary";
import { setConsent } from "./people";

// واجهة ولي الأمر والطالب: بيانات الأبناء (أو بيانات نفسه) بعد الموافقة
export const meRouter = Router();
meRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);

meRouter.get("/children", wrap(async (req, res) => {
  if (req.user.kind !== "guardian") throw new HttpError(403, "guardians_only", "لأولياء الأمور فقط", "Guardians only");
  const links = await prisma.guardianLink.findMany({ where: { guardianId: req.user.id }, include: { student: { include: { student: { include: { unit: true } } } } } });
  const consents = await prisma.consent.findMany({ where: { guardianId: req.user.id, kind: { in: ["data_processing", "communications"] }, withdrawnAt: null } });
  const granted = new Set(consents.filter((c) => c.kind === "data_processing").map((c) => c.studentId));
  const comms = new Set(consents.filter((c) => c.kind === "communications").map((c) => c.studentId));
  res.json(listOf(links.map((l) => ({
    id: l.studentId, name: l.student.name, relation: l.relation,
    consentRequired: !granted.has(l.studentId),
    // الموافقة على استقبال الرسائل خارج التطبيق (بريد، رسائل نصية، واتساب)
    communicationsConsent: comms.has(l.studentId),
    // قبل الموافقة: الاسم بس
    unit: granted.has(l.studentId) ? l.student.student?.unit?.name ?? null : null,
  }))));
}));

meRouter.get("/children/:id", wrap(async (req, res) => {
  if (req.user.kind !== "guardian") throw new HttpError(403, "guardians_only", "لأولياء الأمور فقط", "Guardians only");
  const link = await prisma.guardianLink.findUnique({ where: { guardianId_studentId: { guardianId: req.user.id, studentId: req.params.id } } });
  if (!link) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  const ok = await prisma.consent.findFirst({ where: { guardianId: req.user.id, studentId: link.studentId, kind: "data_processing", withdrawnAt: null } });
  if (!ok) throw new HttpError(403, "consent_required", "الموافقة على معالجة البيانات مطلوبة", "Consent required");
  const p = await prisma.studentProfile.findUnique({ where: { userId: link.studentId }, include: { user: { select: { name: true } }, unit: true } });
  const sections = await prisma.enrollment.findMany({ where: { studentId: link.studentId, status: "active" }, include: { section: { include: { course: true, term: true, staff: { include: { user: { select: { name: true } } } } } } } });
  await audit(req, { action: "student.viewed", schoolId: p?.schoolId, targetType: "Student", targetId: link.studentId });
  res.json({
    id: link.studentId, name: p?.user.name, studentNo: p?.studentNo, unit: p?.unit?.name ?? null,
    sections: sections.map((e) => ({ id: e.sectionId, name: e.section.name, course: e.section.course.name, term: e.section.term.name, staff: e.section.staff.map((s) => ({ name: s.user.name, role: s.role })) })),
  });
}));

meRouter.post("/children/:id/consent", wrap(async (req, res) => {
  if (req.user.kind !== "guardian") throw new HttpError(403, "guardians_only", "لأولياء الأمور فقط", "Guardians only");
  const b = z.object({ kind: z.enum(["data_processing", "media", "communications"]), granted: z.boolean() }).parse(req.body);
  const link = await prisma.guardianLink.findUnique({ where: { guardianId_studentId: { guardianId: req.user.id, studentId: req.params.id } } });
  if (!link) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  await setConsent(req, req.user.orgId, req.user.id, link.studentId, b.kind, b.granted, "self");
  res.json({ ok: true });
}));

meRouter.get("/profile", wrap(async (req, res) => {
  if (req.user.kind !== "student") throw new HttpError(403, "students_only", "للطلاب فقط", "Students only");
  const p = await prisma.studentProfile.findUnique({ where: { userId: req.user.id }, include: { user: { select: { name: true } }, unit: true } });
  const sections = await prisma.enrollment.findMany({ where: { studentId: req.user.id, status: "active" }, include: { section: { include: { course: true, term: true } } } });
  res.json({ name: p?.user.name, studentNo: p?.studentNo, unit: p?.unit?.name ?? null, sections: sections.map((e) => ({ id: e.sectionId, name: e.section.name, course: e.section.course.name, term: e.section.term.name })) });
}));

// ملخص الطالب لنفسه
meRouter.get("/summary", wrap(async (req, res) => {
  if (req.user.kind !== "student") throw new HttpError(403, "students_only", "للطلاب فقط", "Students only");
  res.json(await studentSummary(req.user.orgId, req.user.id));
}));

// ملخص كل الأبناء الموافَق عليهم (للتبديل السريع بينهم) من غير طلب لكل ابن
meRouter.get("/overview", wrap(async (req, res) => {
  if (req.user.kind !== "guardian") throw new HttpError(403, "guardians_only", "لأولياء الأمور فقط", "Guardians only");
  const ok = await prisma.consent.findMany({ where: { guardianId: req.user.id, kind: "data_processing", withdrawnAt: null }, select: { studentId: true } });
  const links = await prisma.guardianLink.findMany({ where: { guardianId: req.user.id, studentId: { in: ok.map((c) => c.studentId) } }, include: { student: { select: { name: true } } } });
  const items = await Promise.all(links.map(async (l) => {
    const s = await studentSummary(req.user.orgId, l.studentId);
    return { id: l.studentId, name: l.student.name, overdue: s.overdue.length, upcoming: s.upcoming.length, recentGrades: s.recentGrades.length };
  }));
  res.json(listOf(items));
}));

meRouter.get("/children/:id/summary", wrap(async (req, res) => {
  if (req.user.kind !== "guardian") throw new HttpError(403, "guardians_only", "لأولياء الأمور فقط", "Guardians only");
  const link = await prisma.guardianLink.findUnique({ where: { guardianId_studentId: { guardianId: req.user.id, studentId: req.params.id } }, include: { student: { select: { name: true } } } });
  if (!link) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  const ok = await prisma.consent.findFirst({ where: { guardianId: req.user.id, studentId: link.studentId, kind: "data_processing", withdrawnAt: null } });
  if (!ok) throw new HttpError(403, "consent_required", "الموافقة على معالجة البيانات مطلوبة", "Consent required");
  await audit(req, { action: "student.viewed", targetType: "Student", targetId: link.studentId });
  res.json({ student: { id: link.studentId, name: link.student.name }, ...(await studentSummary(req.user.orgId, link.studentId)) });
}));

// المرشد الأكاديمي: طلابه وملخص كل واحد (عرض فقط). الاطلاع بيتسجّل في التدقيق.
meRouter.get("/advisees", wrap(async (req, res) => {
  const links = await prisma.advisorLink.findMany({ where: { advisorId: req.user.id }, select: { studentId: true } });
  const us = await prisma.user.findMany({ where: { id: { in: links.map((l) => l.studentId) }, orgId: req.user.orgId, status: "active" }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  res.json(listOf(us));
}));
meRouter.get("/advisees/:id/summary", wrap(async (req, res) => {
  const link = await prisma.advisorLink.findUnique({ where: { advisorId_studentId: { advisorId: req.user.id, studentId: req.params.id } } });
  const st = link ? await prisma.user.findFirst({ where: { id: req.params.id, orgId: req.user.orgId }, select: { id: true, name: true } }) : null;
  if (!st) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  await audit(req, { action: "student.viewed", targetType: "Student", targetId: st.id, meta: { by: "advisor" } });
  res.json({ student: st, ...(await studentSummary(req.user.orgId, st.id)) });
}));
