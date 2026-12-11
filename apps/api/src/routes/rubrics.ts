import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError } from "../core/middleware";
import { courseAccess, need } from "../services/courseAccess";
import { assertNotFrozen } from "../services/finalGrades";
import { type Criterion, rubricMax, withIds } from "../services/rubric";

// رُبريك التصحيح لكل تكليف (L7)
export const rubricsRouter = Router();
rubricsRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const nf = () => new HttpError(404, "not_found", "غير موجود", "Not found");

const level = z.object({ label: z.string().trim().min(1).max(80), points: z.number().min(0).max(10000), description: z.string().trim().max(500).optional() });
const criterion = z.object({ id: z.string().max(60).optional(), title: z.string().trim().min(1).max(120), description: z.string().trim().max(500).optional(), levels: z.array(level).min(2).max(8) });

async function loadAssignment(req: any, id: string) {
  const a = await prisma.assignment.findFirst({ where: { id, orgId: req.user.orgId } });
  if (!a) throw nf();
  const ctx = await courseAccess(req, a.sectionId);
  return { a, ctx };
}

rubricsRouter.put("/assignments/:id/rubric", wrap(async (req, res) => {
  const { a, ctx } = await loadAssignment(req, req.params.id);
  need(ctx, ["editor"], req); await assertNotFrozen(a.sectionId);
  const b = z.object({ criteria: z.array(criterion).min(1).max(20) }).parse(req.body);
  const criteria = withIds(b.criteria);
  if (rubricMax(criteria) <= 0) throw new HttpError(400, "rubric_zero", "مجموع نقاط الرُبريك لازم يكون أكبر من صفر", "Rubric total must be greater than zero");
  // بعد ما تتصحّح تسليمات بيه مينفعش يتغيّر (الدرجات اتحسبت على أساسه)
  if (await prisma.submission.count({ where: { assignmentId: a.id, rubricScores: { not: null as any } } })) throw new HttpError(409, "rubric_in_use", "تم التصحيح بهذا الرُبريك فلا يمكن تعديله", "Grading has started with this rubric, it cannot be changed");
  await prisma.rubric.upsert({ where: { assignmentId: a.id }, update: { criteria }, create: { orgId: a.orgId, assignmentId: a.id, criteria, createdBy: req.user.id } });
  await audit(req, { action: "rubric.saved", schoolId: ctx.section.schoolId, targetType: "Assignment", targetId: a.id, meta: { criteria: criteria.length } });
  res.json({ ok: true, criteria, maxTotal: rubricMax(criteria) });
}));

rubricsRouter.get("/assignments/:id/rubric", wrap(async (req, res) => {
  const { a, ctx } = await loadAssignment(req, req.params.id);
  // الطالب وولي الأمر بيشوفوا الرُبريك بعد نشر التكليف (عشان يعرفوا بيتقيّموا إزاي)
  if (ctx.role !== "editor" && ctx.role !== "grader" && !a.publishedAt) throw nf();
  const r = await prisma.rubric.findUnique({ where: { assignmentId: a.id } });
  if (!r) return res.json({ criteria: [], maxTotal: 0 });
  res.json({ criteria: r.criteria, maxTotal: rubricMax(r.criteria as unknown as Criterion[]) });
}));
