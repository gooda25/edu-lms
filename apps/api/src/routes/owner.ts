import { DATA_REGIONS, defaultCurrency, defaultDataRegion, orgProfile } from "../core/region";
import { isSettingKey, parseSetting, SETTINGS } from "../core/settingsRegistry";
import { encryptField } from "../core/crypto";
import { webhookUrlProblem } from "../core/safeUrl";
import { Router } from "express";
import { z } from "zod";
import { SYSTEM_ROLES, t } from "@lms/shared";
import { audit } from "../core/audit";
import { isProd, LOCK_MINUTES, MAX_FAILED_LOGINS, OWNER_COOKIE, OWNER_SESSION_SEC } from "../core/config";
import { prisma } from "../core/db";
import { listOf, paging } from "../core/paging";
import { configureProviders, providerStatus } from "../services/notifications/adapters";
import { EXTERNAL_CHANNELS, getProvider } from "../services/notifications/providers";
import { purgeDemo, seedDemo } from "../services/demo";
import { authOwner, authOwnerSetup, HttpError } from "../core/middleware";
import { checkTotp, hashPassword, newOrgCode, newTotpSecret, randomToken, sha256, signAccess, signingKeyFor, verifyPassword } from "../core/security";

export const ownerRouter = Router();
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);

ownerRouter.post("/login", wrap(async (req, res) => {
  const b = z.object({ email: z.string().email(), password: z.string(), totp: z.string().optional() }).parse(req.body);
  const bad = new HttpError(401, "invalid_credentials", "بيانات الدخول غير صحيحة", "Invalid credentials");
  const a = await prisma.platformAdmin.findUnique({
    where: { email: b.email.toLowerCase() },
    select: { id: true, passwordHash: true, totpEnabled: true, totpSecret: true, failedLogins: true, lockedUntil: true },
  });
  if (!a) throw bad;
  if (a.lockedUntil && a.lockedUntil > new Date()) throw new HttpError(429, "account_locked", "الحساب مقفل مؤقتًا", "Account temporarily locked");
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
    throw new HttpError(401, "two_factor_invalid", "رمز التحقق مطلوب أو غير صحيح", "2FA code required or invalid");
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
  if (!a?.totpSecret || !checkTotp(a.totpSecret, code)) throw new HttpError(400, "invalid_code", "الرمز غير صحيح", "Invalid code");
  await prisma.platformAdmin.update({ where: { id: a.id }, data: { totpEnabled: true } });
  await audit(req, { action: "owner.2fa_enabled", actorType: "owner" });
  res.json({ ok: true });
}));

ownerRouter.use(authOwner);
ownerRouter.get("/me", (req, res) => res.json({ id: req.owner!.id }));

// أسئلة المساعد الذكي اللي ماتفهمتش (من غير أسماء) عشان نقرر نضيف أنواع جديدة
ownerRouter.get("/assistant-unknown", wrap(async (_req, res) => {
  const rows = await prisma.assistantUnknownQuestion.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
  res.json({ items: rows.map((r) => ({ id: r.id, orgId: r.orgId, question: r.question, createdAt: r.createdAt })) });
}));

ownerRouter.get("/orgs", wrap(async (_req, res) => {
  const { take, skip } = paging(_req, 100);
  const [items, total] = await Promise.all([prisma.organization.findMany({ include: { license: true, _count: { select: { schools: true, users: true } } }, orderBy: { createdAt: "desc" }, take, skip }), prisma.organization.count()]);
  res.json(listOf(items, total));
}));

const createOrg = z.object({
  name: z.string().min(2),
  institutionType: z.enum(["school", "university", "institute"]).default("school"),
  nameEn: z.string().min(2).max(120).optional(),
  country: z.string().length(2).transform((c) => c.toUpperCase()).default("EG"),
  currency: z.string().regex(/^[A-Za-z]{3}$/).transform((c) => c.toUpperCase()).optional(), // ISO 4217، والافتراضي من البلد
  locale: z.enum(["ar", "en"]).default("ar"),
  dataRegion: z.enum(DATA_REGIONS).optional(), // مكان استضافة البيانات، والافتراضي من البلد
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
        name: b.name, nameEn: b.nameEn ?? null, institutionType: b.institutionType, country: b.country, currency: b.currency ?? defaultCurrency(b.country), locale: b.locale, dataRegion: b.dataRegion ?? defaultDataRegion(b.country), timezone: b.timezone, isDemo: b.isDemo ?? false,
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
  await audit(req, { action: "organization.created", orgId: out.org.id, targetType: "Organization", targetId: out.org.id });
  res.status(201).json({ orgId: out.org.id, code: out.org.code, schoolId: out.school.id, adminId: out.admin.id, initialPassword: password });
}));

// تغيير الدولة والعملة ومكان البيانات: قرار تعاقدي بيمرّ على المالك بسبب مكتوب وبيتسجّل. العميل مبيغيّرهمش بنفسه.
ownerRouter.put("/orgs/:id/profile", wrap(async (req, res) => {
  const b = z.object({
    country: z.string().length(2).transform((c) => c.toUpperCase()).optional(), currency: z.string().regex(/^[A-Za-z]{3}$/).transform((c) => c.toUpperCase()).optional(),
    dataRegion: z.enum(DATA_REGIONS).optional(), nameEn: z.string().min(2).max(120).nullable().optional(), reason: z.string().trim().min(5).max(300),
  }).parse(req.body);
  const org = await prisma.organization.findUnique({ where: { id: req.params.id } });
  if (!org) throw new HttpError(404, "tenant_not_found", "المؤسسة غير موجودة", "Tenant not found");
  const { reason, ...data } = b;
  const o = await prisma.organization.update({ where: { id: org.id }, data });
  await audit(req, { action: "organization.profile_changed", orgId: org.id, targetType: "Organization", targetId: org.id, meta: { ...data, reason, from: { country: org.country, currency: org.currency, dataRegion: org.dataRegion } } });
  res.json(orgProfile(o));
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
  await audit(req, { action: "license.updated", orgId: req.params.id, targetType: "License", targetId: req.params.id, meta: b });
  res.json(lic);
}));

ownerRouter.post("/orgs/:id/status", wrap(async (req, res) => {
  const { status } = z.object({ status: z.enum(["active", "suspended"]) }).parse(req.body);
  await prisma.organization.update({ where: { id: req.params.id }, data: { status } });
  await audit(req, { action: "organization.status_changed", orgId: req.params.id, meta: { status } });
  res.json({ ok: true });
}));

ownerRouter.get("/settings", wrap(async (_req, res) => {
  const rows = await prisma.platformSetting.findMany({ orderBy: { key: "asc" } });
  // التعريفات (النوع والحدود والافتراضي والوصف) عشان اللوحة تعرض وتتحقق من غير تخمين
  const defs = Object.entries(SETTINGS).map(([key, d]) => ({ key, type: d.type, default: d.default, ar: d.ar, en: d.en, shared: !!(d as any).shared, ...("min" in d ? { min: d.min, max: d.max } : {}) }));
  res.json({ ...listOf(rows), defs });
}));
ownerRouter.put("/settings/:key", wrap(async (req, res) => {
  const { value } = z.object({ value: z.any() }).parse(req.body);
  // المفتاح لازم يكون معرّف في السجل والقيمة بنوعه (نفس قاعدة SMS)
  if (!isSettingKey(req.params.key)) throw new HttpError(400, "unknown_setting", "إعداد غير معروف", "Unknown setting");
  const parsed = parseSetting(req.params.key, value);
  if (!parsed.ok) throw new HttpError(400, "invalid_setting", parsed.error, "Invalid setting value");
  const s = await prisma.platformSetting.upsert({ where: { key: req.params.key }, update: { value: parsed.value as any }, create: { key: req.params.key, value: parsed.value as any } });
  await audit(req, { action: "setting.updated", targetType: "PlatformSetting", targetId: req.params.key });
  // اختيار المزوّدين وإعداداتهم بيسري فورًا من غير إعادة تشغيل (الأسرار في البيئة بتحتاج إعادة تشغيل)
  if (req.params.key.startsWith("notifications.provider")) await configureProviders();
  res.json(s);
}));

// إدارة توكنات الخدمة للوحة الأم. القيمة بتظهر مرة واحدة مع مفتاح التوقيع.
ownerRouter.post("/service-tokens", wrap(async (req, res) => {
  const b = z.object({ name: z.string().min(2), scopes: z.array(z.enum(["read", "license", "suspend"])).min(1), allowedIps: z.array(z.string()).default([]), days: z.number().int().min(1).max(90).default(90) }).parse(req.body);
  const row = await prisma.serviceToken.create({ data: { name: b.name, scopes: b.scopes, allowedIps: b.allowedIps, tokenHash: "pending", expiresAt: new Date(Date.now() + b.days * 864e5) } });
  const token = `svc_${row.id}.${randomToken()}`;
  await prisma.serviceToken.update({ where: { id: row.id }, data: { tokenHash: sha256(token) } });
  await audit(req, { action: "service_token.created", targetType: "ServiceToken", targetId: row.id, meta: { scopes: b.scopes } });
  res.status(201).json({ id: row.id, token, signingKey: signingKeyFor(row.id), expiresAt: row.expiresAt });
}));
ownerRouter.get("/service-tokens", wrap(async (_req, res) => {
  res.json(listOf(await prisma.serviceToken.findMany({ select: { id: true, name: true, scopes: true, allowedIps: true, expiresAt: true, revokedAt: true, lastUsedAt: true }, orderBy: { createdAt: "desc" } })));
}));
ownerRouter.post("/service-tokens/:id/revoke", wrap(async (req, res) => {
  await prisma.serviceToken.update({ where: { id: req.params.id }, data: { revokedAt: new Date() } });
  await audit(req, { action: "service_token.revoked", targetType: "ServiceToken", targetId: req.params.id });
  res.json({ ok: true });
}));

// الوضع التجريبي: مؤسسة isDemo بس. البيانات التجريبية بتتحط وبتتمسح من هنا من غير لمس بيانات حقيقية.
ownerRouter.post("/orgs/:id/demo-data", wrap(async (req, res) => {
  const org = await prisma.organization.findUnique({ where: { id: req.params.id }, include: { schools: { take: 1 } } });
  if (!org?.isDemo || !org.schools[0]) throw new HttpError(400, "not_a_demo_organization", "المؤسسة ليست تجريبية", "Not a demo organization");
  const out = await seedDemo(org.id, org.schools[0].id);
  await audit(req, { action: "demo.seeded", orgId: org.id, targetType: "Organization", targetId: org.id });
  res.status(201).json({ teachers: out.teachers, students: out.students });
}));
ownerRouter.delete("/orgs/:id/demo-data", wrap(async (req, res) => {
  const org = await prisma.organization.findUnique({ where: { id: req.params.id } });
  if (!org?.isDemo) throw new HttpError(400, "not_a_demo_organization", "المؤسسة ليست تجريبية", "Not a demo organization");
  const out = await purgeDemo(org.id);
  await audit(req, { action: "demo.purged", orgId: org.id, targetType: "Organization", targetId: org.id, meta: out });
  res.json(out);
}));

// ربط المؤسسة بمنتج تاني. بيتسجّل من هنا بموافقة المالك (مش من العميل) والعنوان http/https بس.
const httpUrl = z.string().url().refine((u) => /^https?:\/\//i.test(u), "http/https only");
ownerRouter.post("/product-links", wrap(async (req, res) => {
  const b = z.object({ organizationId: z.string(), schoolId: z.string().nullable().optional(), product: z.enum(["sms", "maktbaty"]), externalOrganizationId: z.string().min(1), externalSchoolId: z.string().nullable().optional(), webhookUrl: httpUrl, externalLinkId: z.string().min(1).max(100).optional(), signingKey: z.string().min(32).max(200).optional(), oidcIssuer: httpUrl.optional(), oidcClientId: z.string().min(1).max(200).optional(), oidcClientSecret: z.string().min(8).max(300).optional(), mode: z.enum(["live", "staging"]).default("live") }).parse(req.body);
  const urlProblem = webhookUrlProblem(b.webhookUrl);
  if (urlProblem) throw new HttpError(400, "unsafe_webhook_url", "عنوان التسليم غير مسموح", "Webhook URL is not allowed");
  const org = await prisma.organization.findUnique({ where: { id: b.organizationId } });
  if (!org) throw new HttpError(404, "tenant_not_found", "المؤسسة غير موجودة", "Tenant not found");
  if (b.schoolId && !(await prisma.school.findFirst({ where: { id: b.schoolId, orgId: org.id } }))) throw new HttpError(400, "school_not_in_organization", "الفرع لا يتبع المؤسسة", "School does not belong to the organization");
  const dup = await prisma.productLink.findFirst({ where: { organizationId: org.id, product: b.product, schoolId: b.schoolId ?? null } });
  if (dup) throw new HttpError(409, "link_exists", "الربط موجود بالفعل", "Link already exists");
  if (b.oidcIssuer && webhookUrlProblem(b.oidcIssuer)) throw new HttpError(400, "unsafe_oidc_issuer", "عنوان مزوّد الهوية غير مسموح", "OIDC issuer is not allowed");
  const { signingKey, oidcClientSecret, ...rest } = b;
  // مفتاح التوقيع بيتحفظ مشفّر وماينفعش يتقرا تاني (بيظهر مرة واحدة عند المنتج التاني)
  const link = await prisma.productLink.create({ data: { ...rest, schoolId: b.schoolId ?? null, externalSchoolId: b.externalSchoolId ?? null, signingKeyEnc: signingKey ? encryptField(signingKey) : null, oidcClientSecretEnc: oidcClientSecret ? encryptField(oidcClientSecret) : null } });
  await audit(req, { action: "product_link.created", orgId: org.id, targetType: "ProductLink", targetId: link.id, meta: { product: b.product, mode: b.mode } });
  res.status(201).json({ ...link, signingKeyEnc: undefined, oidcClientSecretEnc: undefined, hasSigningKey: !!link.signingKeyEnc, hasOidc: !!link.oidcClientSecretEnc });
}));
ownerRouter.get("/product-links", wrap(async (req, res) => {
  const { take, skip } = paging(req, 100);
  const [items, total] = await Promise.all([prisma.productLink.findMany({ orderBy: { createdAt: "desc" }, take, skip }), prisma.productLink.count()]);
  res.json(listOf(items.map(({ signingKeyEnc, oidcClientSecretEnc, ...l }) => ({ ...l, hasSigningKey: !!signingKeyEnc, hasOidc: !!oidcClientSecretEnc })), total));
}));
ownerRouter.post("/product-links/:id/:action(pause|resume)", wrap(async (req, res) => {
  const link = await prisma.productLink.findUnique({ where: { id: req.params.id } });
  if (!link) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  await prisma.productLink.update({ where: { id: link.id }, data: { status: req.params.action === "pause" ? "paused" : "active" } });
  await audit(req, { action: req.params.action === "pause" ? "product_link.paused" : "product_link.resumed", orgId: link.organizationId, targetType: "ProductLink", targetId: link.id });
  res.json({ ok: true });
}));

// حالة مزوّدي الإشعارات (من غير أي سر) وإرسال رسالة تجريبية للتأكد بعد التركيب
ownerRouter.get("/notification-providers", wrap(async (_req, res) => res.json(listOf(await providerStatus()))));
ownerRouter.post("/notification-providers/test", wrap(async (req, res) => {
  const b = z.object({ channel: z.enum(EXTERNAL_CHANNELS as [string, ...string[]]), to: z.string().min(5).max(200) }).parse(req.body);
  const provider = getProvider(b.channel as any);
  if (!provider) throw new HttpError(409, "provider_not_configured", "القناة غير مفعّلة بعد", "Channel is not enabled yet");
  const ok = b.channel === "email" ? z.string().email().safeParse(b.to).success : b.channel === "push" ? b.to.length >= 10 : /^\+?\d{8,15}$/.test(b.to);
  if (!ok) throw new HttpError(400, "invalid_address", "العنوان غير صالح للقناة", "Invalid address for this channel");
  const r = await provider.send({ channel: b.channel as any, to: [b.to], title: "رسالة تجريبية", body: "هذه رسالة تجريبية من لوحة المالك للتأكد من إعداد القناة.", locale: "ar", notificationId: "test", deliveryId: "test" });
  await audit(req, { action: "notification_provider.tested", targetType: "NotificationProvider", targetId: provider.name, meta: { channel: b.channel, ok: r.ok } });
  res.json({ ok: r.ok, provider: provider.name, ...(r.ok ? { providerMessageId: r.providerMessageId } : { permanent: r.permanent, error: r.error }) });
}));
