import { Router } from "express";
import { z } from "zod";
import { SYSTEM_ROLES, t } from "@lms/shared";
import { audit } from "../core/audit";
import { isProd, LOCK_MINUTES, MAX_FAILED_LOGINS, OWNER_COOKIE, OWNER_SESSION_SEC } from "../core/config";
import { prisma } from "../core/db";
import { purgeDemo, seedDemo } from "../services/demo";
import { authOwner, authOwnerSetup, HttpError } from "../core/middleware";
import { checkTotp, hashPassword, newOrgCode, newTotpSecret, randomToken, sha256, signAccess, signingKeyFor, verifyPassword } from "../core/security";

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
  // 2FA إجباري للمالك: لو مش مفعّل، التوكن محدود لإعداده بس
  if (!a.totpEnabled) {
    await prisma.platformAdmin.update({ where: { id: a.id }, data: { failedLogins: 0, lockedUntil: null } });
    return res.json({ setupRequired: true, setupToken: signAccess({ sub: a.id, kind: "owner_setup" }) });
  }
  if (!(b.totp && a.totpSecret && checkTotp(a.totpSecret, b.totp))) {
    await prisma.platformAdmin.update({ where: { id: a.id }, data: { failedLogins: a.failedLogins + 1 >= MAX_FAILED_LOGINS ? 0 : a.failedLogins + 1, lockedUntil: a.failedLogins + 1 >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60000) : null } });
    throw new HttpError(401, t("رمز التحقق مطلوب أو غير صحيح", "2FA code required or invalid", req.locale));
  }
  await prisma.platformAdmin.update({ where: { id: a.id }, data: { failedLogins: 0, lockedUntil: null } });
  await audit(req, { action: "owner.login", actorId: a.id, actorType: "owner" });
  // جلسة المالك في كوكي httpOnly (مش بتتشاف من JS)
  const accessToken = signAccess({ sub: a.id, kind: "owner" });
  res.cookie(OWNER_COOKIE, accessToken, { httpOnly: true, sameSite: "strict", secure: isProd(), path: "/api/owner/panel", maxAge: OWNER_SESSION_SEC * 1000 });
  res.json({ ok: true, accessToken });
}));

ownerRouter.post("/logout", (_req, res) => { res.clearCookie(OWNER_COOKIE, { path: "/api/owner/panel" }); res.json({ ok: true }); });

ownerRouter.post("/2fa/setup", authOwnerSetup, wrap(async (req, res) => {
  const secret = newTotpSecret();
  await prisma.platformAdmin.update({ where: { id: req.owner!.id }, data: { totpSecret: secret, totpEnabled: false } });
  res.json({ secret, otpauth: `otpauth://totp/LMS-Owner?secret=${secret}&issuer=LMS` });
}));

ownerRouter.post("/2fa/enable", authOwnerSetup, wrap(async (req, res) => {
  const { code } = z.object({ code: z.string() }).parse(req.body);
  const a = await prisma.platformAdmin.findUnique({ where: { id: req.owner!.id }, select: { id: true, totpSecret: true } });
  if (!a?.totpSecret || !checkTotp(a.totpSecret, code)) throw new HttpError(400, t("الرمز غير صحيح", "Invalid code", req.locale));
  await prisma.platformAdmin.update({ where: { id: a.id }, data: { totpEnabled: true } });
  await audit(req, { action: "owner.2fa_enabled", actorType: "owner" });
  res.json({ ok: true });
}));

ownerRouter.use(authOwner);
ownerRouter.get("/me", (req, res) => res.json({ id: req.owner!.id }));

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
        code: newOrgCode(),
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
  res.status(201).json({ orgId: out.org.id, code: out.org.code, schoolId: out.school.id, adminId: out.admin.id, initialPassword: password });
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

// إدارة توكنات الخدمة للوحة الأم. القيمة بتظهر مرة واحدة مع مفتاح التوقيع.
ownerRouter.post("/service-tokens", wrap(async (req, res) => {
  const b = z.object({ name: z.string().min(2), scopes: z.array(z.enum(["read", "license", "suspend"])).min(1), allowedIps: z.array(z.string()).default([]), days: z.number().int().min(1).max(90).default(90) }).parse(req.body);
  const row = await prisma.serviceToken.create({ data: { name: b.name, scopes: b.scopes, allowedIps: b.allowedIps, tokenHash: "pending", expiresAt: new Date(Date.now() + b.days * 864e5) } });
  const token = `svc_${row.id}.${randomToken()}`;
  await prisma.serviceToken.update({ where: { id: row.id }, data: { tokenHash: sha256(token) } });
  await audit(req, { action: "service_token.create", targetType: "ServiceToken", targetId: row.id, meta: { scopes: b.scopes } });
  res.status(201).json({ id: row.id, token, signingKey: signingKeyFor(row.id), expiresAt: row.expiresAt });
}));
ownerRouter.get("/service-tokens", wrap(async (_req, res) => {
  res.json(await prisma.serviceToken.findMany({ select: { id: true, name: true, scopes: true, allowedIps: true, expiresAt: true, revokedAt: true, lastUsedAt: true } }));
}));
ownerRouter.post("/service-tokens/:id/revoke", wrap(async (req, res) => {
  await prisma.serviceToken.update({ where: { id: req.params.id }, data: { revokedAt: new Date() } });
  await audit(req, { action: "service_token.revoke", targetType: "ServiceToken", targetId: req.params.id });
  res.json({ ok: true });
}));

// الوضع التجريبي: مؤسسة isDemo بس. البيانات التجريبية بتتحط وبتتمسح من هنا من غير لمس بيانات حقيقية.
ownerRouter.post("/orgs/:id/demo-data", wrap(async (req, res) => {
  const org = await prisma.organization.findUnique({ where: { id: req.params.id }, include: { schools: { take: 1 } } });
  if (!org?.isDemo || !org.schools[0]) throw new HttpError(400, t("المؤسسة ليست تجريبية", "Not a demo organization", req.locale));
  const out = await seedDemo(org.id, org.schools[0].id);
  await audit(req, { action: "demo.seed", orgId: org.id, targetType: "Organization", targetId: org.id });
  res.status(201).json({ teachers: out.teachers, students: out.students });
}));
ownerRouter.delete("/orgs/:id/demo-data", wrap(async (req, res) => {
  const org = await prisma.organization.findUnique({ where: { id: req.params.id } });
  if (!org?.isDemo) throw new HttpError(400, t("المؤسسة ليست تجريبية", "Not a demo organization", req.locale));
  const out = await purgeDemo(org.id);
  await audit(req, { action: "demo.purge", orgId: org.id, targetType: "Organization", targetId: org.id, meta: out });
  res.json(out);
}));
