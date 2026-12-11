import { Router } from "express";
import { prisma } from "../core/db";
import { authUser, HttpError } from "../core/middleware";
import { rewardsOf } from "../services/rewards";

export const rewardsRouter = Router();
rewardsRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);

// نقاط وشارات الطالب نفسه. مفيش ترتيب ولا مقارنة بين الطلاب.
rewardsRouter.get("/rewards", wrap(async (req, res) => {
  if (req.user.kind !== "student") throw new HttpError(403, "students_only", "للطلاب فقط", "Students only");
  res.json(await rewardsOf(req.user.orgId, req.user.id));
}));

// ولي الأمر يشوف نقاط ابنه (بنفس شرط الموافقة)
rewardsRouter.get("/children/:id/rewards", wrap(async (req, res) => {
  if (req.user.kind !== "guardian") throw new HttpError(403, "guardians_only", "لأولياء الأمور فقط", "Guardians only");
  const link = await prisma.guardianLink.findUnique({ where: { guardianId_studentId: { guardianId: req.user.id, studentId: req.params.id } } });
  if (!link) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  const ok = await prisma.consent.findFirst({ where: { guardianId: req.user.id, studentId: link.studentId, kind: "data_processing", withdrawnAt: null } });
  if (!ok) throw new HttpError(403, "consent_required", "الموافقة على معالجة البيانات مطلوبة", "Consent required");
  res.json(await rewardsOf(req.user.orgId, link.studentId));
}));
