import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError, requirePermission, scopeSchoolIds } from "../core/middleware";
import { listOf } from "../core/paging";
import { assertNotSmsManaged } from "../services/integration/guard";
import { evaluate, isSmsManaged, policyFor, runPromotion } from "../services/promotion";

// الترقية السنوية للناجحين. المعاينة للكل (حتى المؤسسة المربوطة بـSMS: توصية بس)، والتنفيذ اليدوي للمؤسسة غير المربوطة.
export const promotionRouter = Router();
promotionRouter.use(authUser, requirePermission("student.manage"));
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const mappings = z.array(z.object({ fromUnitId: z.string(), toUnitId: z.string().nullable().optional(), graduate: z.boolean().optional() })).max(200).default([]);

async function yearOf(req: any, id: string) {
  const y = await prisma.academicYear.findFirst({ where: { id, orgId: req.user.orgId } });
  if (!y) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  return y;
}

promotionRouter.get("/policy", wrap(async (req, res) => res.json({ ...(await policyFor(req.user.orgId)), smsManaged: await isSmsManaged(req.user.orgId) })));

// معاينة: ملخص لكل وحدة + قايمة الطلاب (بحد) من غير أي تغيير
promotionRouter.get("/preview", wrap(async (req, res) => {
  const y = await yearOf(req, String(req.query.yearId ?? ""));
  const schools = await scopeSchoolIds(req);
  const { policy, rows } = await evaluate(req.user.orgId, y.id, [], schools);
  const units = new Map((await prisma.unit.findMany({ where: { orgId: req.user.orgId, id: { in: [...new Set(rows.flatMap((r) => [r.fromUnitId, r.toUnitId]).filter(Boolean) as string[])] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const groups = new Map<string, Record<string, number>>();
  for (const r of rows.filter((x) => !x.done)) { const k = r.fromUnitId ?? "-"; const g = groups.get(k) ?? {}; g[r.outcome] = (g[r.outcome] ?? 0) + 1; groups.set(k, g); }
  const total: Record<string, number> = {};
  for (const r of rows.filter((x) => !x.done)) total[r.outcome] = (total[r.outcome] ?? 0) + 1;
  res.json({ year: { id: y.id, name: y.name, endsOn: y.endsOn }, policy, smsManaged: await isSmsManaged(req.user.orgId), alreadyProcessed: rows.filter((r) => r.done).length, total,
    units: [...groups].map(([id, g]) => ({ unitId: id, unit: units.get(id) ?? "", ...g })),
    students: rows.filter((r) => !r.done).slice(0, 200).map((r) => ({ studentId: r.studentId, name: r.name, from: units.get(r.fromUnitId ?? "") ?? "", to: units.get(r.toUnitId ?? "") ?? "", outcome: r.outcome, failedSubjects: r.failedSubjects, reason: r.reason })) });
}));

promotionRouter.post("/run", wrap(async (req, res) => {
  await assertNotSmsManaged(req.user.orgId); // مع SMS هو اللي بيرقّي
  const b = z.object({ yearId: z.string(), mappings }).parse(req.body);
  const y = await yearOf(req, b.yearId);
  const r = await runPromotion(req.user.orgId, y.id, { mappings: b.mappings, schoolIds: await scopeSchoolIds(req), mode: "manual", actorId: req.user.id });
  await audit(req, { action: "promotion.run", targetType: "AcademicYear", targetId: y.id, meta: { ...r.counts, mode: "manual" } });
  res.json({ ok: true, result: r });
}));

// المعلّقين (ناقصين، محتاجين تحديد وحدة...) والنتائج المسجّلة
promotionRouter.get("/results", wrap(async (req, res) => {
  const y = await yearOf(req, String(req.query.yearId ?? ""));
  const outcome = z.enum(["promoted", "repeated", "graduated", "incomplete", "needs_mapping", "no_target"]).optional().parse(req.query.outcome);
  const rows = await prisma.studentPromotion.findMany({ where: { orgId: req.user.orgId, yearId: y.id, ...(outcome ? { outcome } : {}) }, orderBy: { at: "desc" }, take: 500 });
  const names = new Map((await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.studentId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  res.json(listOf(rows.map((r) => ({ studentId: r.studentId, name: names.get(r.studentId) ?? "", outcome: r.outcome, failedSubjects: r.failedSubjects, reason: r.reason, mode: r.mode, at: r.at }))));
}));
