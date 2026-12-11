import { privacyRegime } from "../core/region";
import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { t } from "@lms/shared";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, canManageAccount, HttpError, requireFeature, requirePermission, resolveSchoolId, scopeSchoolIds } from "../core/middleware";
import { hashPassword, randomToken } from "../core/security";
import { saveUpload } from "../core/files";
import { listOf, paging } from "../core/paging";

export const adminRouter = Router();
adminRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);

adminRouter.get("/schools", requirePermission("school.manage"), wrap(async (req, res) => {
  const ids = await scopeSchoolIds(req);
  res.json(listOf(await prisma.school.findMany({ where: { id: { in: ids } }, orderBy: { name: "asc" } })));
}));

adminRouter.post("/schools", requirePermission("school.manage"), wrap(async (req, res) => {
  if (req.user!.schoolId) throw new HttpError(403, "organization_admin_only", "مدير مؤسسة فقط", "Organization admin only");
  const b = z.object({ name: z.string().min(2) }).parse(req.body);
  const s = await prisma.school.create({ data: { name: b.name, orgId: req.user!.orgId } });
  await audit(req, { action: "school.created", schoolId: s.id, targetType: "School", targetId: s.id });
  res.status(201).json(s);
}));

adminRouter.get("/users", requirePermission("user.view"), wrap(async (req, res) => {
  const ids = await scopeSchoolIds(req);
  const where = req.user!.schoolId
    ? { orgId: req.user!.orgId, schoolId: { in: ids } }
    : { orgId: req.user!.orgId, OR: [{ schoolId: { in: ids } }, { schoolId: null }] };
  const q = req.query.schoolId as string | undefined;
  if (q && !ids.includes(q)) throw new HttpError(403, "out_of_scope", "خارج نطاقك", "Out of scope");
  const w = q ? { orgId: req.user!.orgId, schoolId: q } : where;
  const { take, skip } = paging(req, 100);
  const [users, total] = await Promise.all([prisma.user.findMany({ where: w, orderBy: { createdAt: "asc" }, take, skip }), prisma.user.count({ where: w })]);
  res.json(listOf(users, total));
}));

const createUser = z.object({
  email: z.string().email(), name: z.string().min(2), schoolId: z.string().nullable().optional(),
  roleKey: z.string(), locale: z.enum(["ar", "en"]).optional(),
});

// بترجّع كلمة مرور عشوائية مرة واحدة بس
adminRouter.post("/users", requirePermission("user.manage"), wrap(async (req, res) => {
  const b = createUser.parse(req.body);
  const me = req.user!;
  // مدير الفرع مينفعش ينشئ مستخدم مؤسسة أو في فرع تاني
  const schoolId = me.schoolId ? await resolveSchoolId(req, b.schoolId ?? me.schoolId) : b.schoolId ? await resolveSchoolId(req, b.schoolId) : null;
  const role = await prisma.role.findFirst({ where: { key: b.roleKey, OR: [{ orgId: me.orgId }, { orgId: null }] } });
  if (!role) throw new HttpError(400, "role_not_found", "دور غير موجود", "Unknown role");
  // ممنوع تدّي دور فيه صلاحيات مش عندك (منع تصعيد الصلاحيات)
  if (role.permissions.some((p) => !me.permissions.has(p)))
    throw new HttpError(403, "privilege_escalation_denied", "لا يمكنك منح صلاحيات أعلى من صلاحياتك", "Cannot grant permissions you lack");
  const password = randomToken().slice(0, 14);
  const u = await prisma.user.create({
    data: { orgId: me.orgId, schoolId, email: b.email.toLowerCase(), name: b.name, locale: b.locale ?? "ar", passwordHash: await hashPassword(password), mustChangePw: true, roles: { create: { roleId: role.id } } },
  });
  await audit(req, { action: "user.created", schoolId, targetType: "User", targetId: u.id });
  res.status(201).json({ user: u, initialPassword: password });
}));

adminRouter.post("/users/:id/suspend", requirePermission("user.manage"), wrap(async (req, res) => {
  if (!(await canManageAccount(req, req.params.id))) throw new HttpError(403, "forbidden", "غير مسموح", "Forbidden");
  await prisma.user.update({ where: { id: req.params.id }, data: { status: "suspended" } });
  await prisma.refreshToken.updateMany({ where: { userId: req.params.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(req, { action: "user.suspended", targetType: "User", targetId: req.params.id });
  res.json({ ok: true });
}));

adminRouter.get("/audit", requirePermission("audit.view"), wrap(async (req, res) => {
  const ids = await scopeSchoolIds(req);
  const where = req.user!.schoolId ? { orgId: req.user!.orgId, schoolId: { in: ids } } : { orgId: req.user!.orgId };
  const { take, skip } = paging(req);
  const [items, total] = await Promise.all([prisma.auditLog.findMany({ where, orderBy: { at: "desc" }, take, skip }), prisma.auditLog.count({ where })]);
  res.json(listOf(items, total));
}));

adminRouter.post("/files", requirePermission("file.upload"), wrap(async (req, res) => {
  const schoolId = await resolveSchoolId(req, req.query.schoolId as string | undefined);
  const f = await saveUpload(req, schoolId);
  await audit(req, { action: "file.uploaded", schoolId, targetType: "FileObject", targetId: f.id });
  res.status(201).json(f);
}));

// مثال على ربط ميزة بترخيص، هيتوسّع بوحدات LMS
adminRouter.get("/features/ping", requireFeature("lms.core"), (_req, res) => res.json({ ok: true }));

// إعدادات المؤسسة (المنهج، مسؤول حماية البيانات، التقويم). لمدير المؤسسة بس.
adminRouter.get("/org", requirePermission("org.manage"), wrap(async (req, res) => {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: req.user!.orgId }, select: { nameEn: true, currency: true, locale: true, dataRegion: true, honorAccessHolds: true, gamification: true, aiAssistant: true, promotionPolicy: true, id: true, code: true, name: true, institutionType: true, country: true, timezone: true, calendar: true, weekendDays: true, curriculum: true, dpoName: true, dpoEmail: true, isDemo: true } });
  res.json({ ...org, privacyRegime: privacyRegime(org.country) });
}));
adminRouter.put("/org", requirePermission("org.manage"), wrap(async (req, res) => {
  if (req.user!.schoolId) throw new HttpError(403, "organization_admin_only", "مدير مؤسسة فقط", "Organization admin only");
  const b = z.object({
    curriculum: z.enum(["egyptian_national", "igcse", "american", "ib", "british", "other"]).nullable().optional(),
    calendar: z.enum(["gregorian", "hijri"]).optional(),
    weekendDays: z.array(z.number().int().min(0).max(6)).max(3).optional(),
    timezone: z.string().refine((z) => { try { new Intl.DateTimeFormat("en", { timeZone: z }); return true; } catch { return false; } }).optional(),
    dpoName: z.string().min(2).max(120).nullable().optional(),
    dpoEmail: z.string().email().nullable().optional(),
    honorAccessHolds: z.boolean().optional(),
    gamification: z.boolean().optional(),
    aiAssistant: z.boolean().optional(),
    nameEn: z.string().min(2).max(120).nullable().optional(),
    locale: z.enum(["ar", "en"]).optional(),
    promotionPolicy: z.object({ auto: z.boolean(), passPercent: z.number().min(0).max(100), maxFailedSubjects: z.number().int().min(0).max(20) }).partial().nullable().optional(),
  }).parse(req.body);
  const { promotionPolicy, ...rest } = b;
  const o = await prisma.organization.update({ where: { id: req.user!.orgId }, data: { ...rest, ...(promotionPolicy === undefined ? {} : { promotionPolicy: promotionPolicy === null ? Prisma.DbNull : promotionPolicy }) } });
  await audit(req, { action: "organization.settings_updated", targetType: "Organization", targetId: o.id, meta: b });
  res.json({ ok: true });
}));
