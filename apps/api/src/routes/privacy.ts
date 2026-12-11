import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError, requirePermission, scopeSchoolIds } from "../core/middleware";
import { erasePerson, exportPerson } from "../services/privacy";

// حقوق الأفراد (حذف وتصدير). مدير المؤسسة (privacy.manage) على نطاقه، وكل شخص يصدّر بياناته بنفسه.
// راوترين بمسارات محددة (مش على /api كله) عشان الـauthUser ما يمسكش مسارات تانية
export const privacyAdminRouter = Router(); // /api/admin/privacy
export const privacyMeRouter = Router(); // /api/me
privacyAdminRouter.use(authUser);
privacyMeRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const nf = () => new HttpError(404, "not_found", "غير موجود", "Not found");

// الشخص (طالب أو ولي أمر) جوه نطاق المستخدم؟ ولي الأمر بنفرعه أو بأي ابن ليه جوه النطاق
async function targetOf(req: any, id: string, kind: "student" | "guardian") {
  const u = await prisma.user.findFirst({ where: { id, orgId: req.user.orgId, kind }, select: { id: true, schoolId: true } });
  if (!u) throw nf();
  const schools = await scopeSchoolIds(req);
  let ok = false;
  if (kind === "student") ok = !!(await prisma.studentProfile.findFirst({ where: { userId: id, schoolId: { in: schools } }, select: { userId: true } }));
  else ok = (!!u.schoolId && schools.includes(u.schoolId)) || (req.user.schoolId === null) || !!(await prisma.guardianLink.findFirst({ where: { guardianId: id, student: { student: { schoolId: { in: schools } } } }, select: { guardianId: true } }));
  if (!ok) throw nf();
  return u;
}

for (const [seg, kind] of [["students", "student"], ["guardians", "guardian"]] as const) {
  privacyAdminRouter.get(`/${seg}/:id/export`, requirePermission("privacy.manage"), wrap(async (req, res) => {
    await targetOf(req, req.params.id, kind);
    const data = await exportPerson(req.user.orgId, req.params.id);
    await audit(req, { action: "privacy.exported", targetType: "User", targetId: req.params.id, meta: { by: "admin" } });
    res.setHeader("content-disposition", `attachment; filename="person-${req.params.id.slice(0, 8)}.json"`).json(data);
  }));
  privacyAdminRouter.post(`/${seg}/:id/erase`, requirePermission("privacy.manage"), wrap(async (req, res) => {
    const b = z.object({ reason: z.string().trim().min(5).max(300), confirm: z.literal(true) }).parse(req.body);
    await targetOf(req, req.params.id, kind);
    const r = await erasePerson(req.user.orgId, req.params.id);
    if (!r.erased) throw new HttpError(409, "erase_failed", "تعذر المسح", "Could not erase");
    // سجل التدقيق بيحتفظ بالمعرّف والسبب بس (مفيش بيانات شخصية)
    await audit(req, { action: "privacy.erased", targetType: "User", targetId: req.params.id, meta: { reason: b.reason, already: !!r.already } });
    res.json({ ok: true, result: { erased: true, already: !!r.already } });
  }));
}

// كل شخص يصدّر بياناته، وولي الأمر يصدّر بيانات ابنه (بشرط موافقته على معالجة البيانات)
privacyMeRouter.get("/privacy/export", wrap(async (req, res) => {
  const data = await exportPerson(req.user.orgId, req.user.id);
  await audit(req, { action: "privacy.exported", targetType: "User", targetId: req.user.id, meta: { by: "self" } });
  res.setHeader("content-disposition", 'attachment; filename="my-data.json"').json(data);
}));
privacyMeRouter.get("/children/:id/export", wrap(async (req, res) => {
  if (req.user.kind !== "guardian") throw new HttpError(403, "guardians_only", "لأولياء الأمور فقط", "Guardians only");
  const link = await prisma.guardianLink.findUnique({ where: { guardianId_studentId: { guardianId: req.user.id, studentId: req.params.id } } });
  if (!link) throw nf();
  if (!(await prisma.consent.findFirst({ where: { guardianId: req.user.id, studentId: link.studentId, kind: "data_processing", withdrawnAt: null } }))) throw new HttpError(403, "consent_required", "الموافقة على معالجة البيانات مطلوبة", "Consent required");
  const data = await exportPerson(req.user.orgId, link.studentId);
  await audit(req, { action: "privacy.exported", targetType: "User", targetId: link.studentId, meta: { by: "guardian" } });
  res.setHeader("content-disposition", 'attachment; filename="child-data.json"').json(data);
}));
