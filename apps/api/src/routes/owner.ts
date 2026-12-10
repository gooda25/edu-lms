import { Router } from "express";
import { z } from "zod";
import { SYSTEM_ROLES, t } from "@lms/shared";
import { audit } from "../core/audit";
import { LOCK_MINUTES, MAX_FAILED_LOGINS } from "../core/config";
import { prisma } from "../core/db";
import { authOwner, HttpError } from "../core/middleware";
import { checkTotp, hashPassword, randomToken, signAccess, verifyPassword } from "../core/security";

export const ownerRouter = Router();
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);

ownerRouter.post("/login", wrap(async (req, res) => {
  const b = z.object({ email: z.string().email(), password: z.string(), totp: z.string().optional() }).parse(req.body);
  const bad = new HttpError(401, t("بيانات الدخول غير صحيحة", "Invalid credentials", req.locale));
  const a = await prisma.platformAdmin.findUnique({
    where: { email: b.email.toLowerCase() },
    select: { id: true, passwordHash: true, totpEnabled: true, totpSecret: true, failedLogins: true, lockedUntil: true },
  });
  if (!a) throw bad;
  if (a.lockedUntil && a.lockedUntil > new Date()) throw new HttpError(429, t("الحساب مقفل مؤقتًا", "Account temporarily locked", req.locale));
  if (!(await verifyPassword(a.passwordHash, b.password))) {
    const failed = a.failedLogins + 1;
    await prisma.platformAdmin.update({ where: { id: a.id }, data: failed >= MAX_FAILED_LOGINS ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60000) } : { failedLogins: failed } });
    throw bad;
  }
  if (a.totpEnabled && !(b.totp && a.totpSecret && checkTotp(a.totpSecret, b.totp)))
    throw new HttpError(401, t("رمز التحقق مطلوب", "2FA code required", req.locale));
  await prisma.platformAdmin.update({ where: { id: a.id }, data: { failedLogins: 0, lockedUntil: null } });
  res.json({ accessToken: signAccess({ sub: a.id, kind: "owner" }) });
}));

ownerRouter.use(authOwner);

ownerRouter.get("/orgs", wrap(async (_req, res) => {
  res.json(await prisma.organization.findMany({ include: { license: true, _count: { select: { schools: true, users: true } } } }));
}));

const createOrg = z.object({
  name: z.string().min(2),
  institutionType: z.enum(["school", "university", "institute"]).default("school"),
  country: z.string().length(2).default("EG"),
  timezone: z.string().default("Africa/Cairo"),
  adminEmail: z.string().email(),
  adminName: z.string().min(2),
  firstSchoolName: z.string().min(2).optional(),
  isDemo: z.boolean().optional(),
});

// ينشئ المؤسسة + فرع أول + الأدوار + رخصة تجريبية (القيم من إعدادات المنصة) + أدمن بكلمة مرور عشوائية
ownerRouter.post("/orgs", wrap(async (req, res) => {
  const b = createOrg.parse(req.body);
  const trial = await prisma.platformSetting.findUnique({ where: { key: "trial.defaults" } });
  const d = (trial?.value ?? {}) as { features?: string[]; maxStudents?: number; storageMb?: number; days?: number };
  const password = randomToken().slice(0, 14);
  const pwHash = await hashPassword(password);
  const out = await prisma.$transaction(async (tx) => {
    const org = await tx.organization.create({
      data: {
        name: b.name, institutionType: b.institutionType, country: b.country, timezone: b.timezone, isDemo: b.isDemo ?? false,
        license: { create: { plan: "trial", features: d.features ?? [], maxStudents: d.maxStudents ?? null, storageMb: d.storageMb ?? null, expiresAt: d.days ? new Date(Date.now() + d.days * 864e5) : null } },
      },
    });
    const school = await tx.school.create({ data: { orgId: org.id, name: b.firstSchoolName ?? b.name } });
    let adminRoleId = "";
    for (const [key, r] of Object.entries(SYSTEM_ROLES)) {
      const role = await tx.role.create({ data: { orgId: org.id, key, name: r.name, permissions: r.permissions, isSystem: true } });
      if (key === "org_admin") adminRoleId = role.id;
    }
    const admin = await tx.user.create({
      data: { orgId: org.id, schoolId: null, email: b.adminEmail.toLowerCase(), name: b.adminName, passwordHash: pwHash, mustChangePw: true, roles: { create: { roleId: adminRoleId } } },
    });
    return { org, school, admin };
  });
  await audit(req, { action: "org.create", orgId: out.org.id, targetType: "Organization", targetId: out.org.id });
  res.status(201).json({ orgId: out.org.id, schoolId: out.school.id, adminId: out.admin.id, initialPassword: password });
}));

ownerRouter.put("/orgs/:id/license", wrap(async (req, res) => {
  const b = z.object({
    plan: z.string(), features: z.array(z.string()), maxStudents: z.number().int().positive().nullable(),
    storageMb: z.number().int().positive().nullable(), expiresAt: z.string().datetime().nullable(),
  }).parse(req.body);
  const lic = await prisma.license.upsert({
    where: { orgId: req.params.id },
    update: { ...b, expiresAt: b.expiresAt ? new Date(b.expiresAt) : null },
    create: { orgId: req.params.id, ...b, expiresAt: b.expiresAt ? new Date(b.expiresAt) : null },
  });
  await audit(req, { action: "license.update", orgId: req.params.id, targetType: "License", targetId: req.params.id, meta: b });
  res.json(lic);
}));

ownerRouter.post("/orgs/:id/status", wrap(async (req, res) => {
  const { status } = z.object({ status: z.enum(["active", "suspended"]) }).parse(req.body);
  await prisma.organization.update({ where: { id: req.params.id }, data: { status } });
  await audit(req, { action: "org.status", orgId: req.params.id, meta: { status } });
  res.json({ ok: true });
}));

ownerRouter.get("/settings", wrap(async (_req, res) => res.json(await prisma.platformSetting.findMany())));
ownerRouter.put("/settings/:key", wrap(async (req, res) => {
  const { value } = z.object({ value: z.any() }).parse(req.body);
  const s = await prisma.platformSetting.upsert({ where: { key: req.params.key }, update: { value }, create: { key: req.params.key, value } });
  await audit(req, { action: "setting.update", targetType: "PlatformSetting", targetId: req.params.key });
  res.json(s);
}));
