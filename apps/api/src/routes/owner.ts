import { DATA_REGIONS, defaultCurrency, defaultDataRegion, orgProfile } from "../core/region";
import { cfg, isSettingKey, parseSetting, SETTINGS } from "../core/settingsRegistry";
import { encryptField } from "../core/crypto";
import { notify } from "../services/notifications/engine";
import { deleteSecret, isSecretName, saveSecret, secretsLocked, secretStatuses, SECRET_DEFS, getSecret, effectiveEnv } from "../core/secrets";
import { testLlmProvider } from "../services/ai/llm";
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

// خروج من كل الأجهزة: أي جلسة مالك اتصدرت قبل دلوقتي بتتلغي (الحالية كمان، فهتدخل من جديد)
ownerRouter.post("/logout-all", authOwner, wrap(async (req, res) => {
  await prisma.platformAdmin.update({ where: { id: req.owner!.id }, data: { sessionsValidAfter: new Date() } });
  await audit(req, { action: "owner.logout_all", actorId: req.owner!.id, actorType: "owner" });
  res.clearCookie(OWNER_COOKIE, { path: "/api/owner/panel" }); res.json({ ok: true });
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
  // إنشاء جهة بفروعها في خطوة واحدة: أسماء فروع إضافية بعد الفرع الأول
  extraSchools: z.array(z.string().trim().min(2).max(120)).max(50).default([]),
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
    for (const name of b.extraSchools) await tx.school.create({ data: { orgId: org.id, name } });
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
// تعديل الترخيص من غير تجديد: أي حقل مش مبعوت بيفضل زي ما هو (تاريخ الانتهاء ماتلمسش إلا لو اتبعت). السعر السنوي اختياري.
const licBody = z.object({
  plan: z.string().min(1).max(60).optional(), features: z.array(z.string().regex(/^[a-z0-9_]+\.[a-z0-9_]+$/, "feature_key")).optional(),
  maxStudents: z.number().int().positive().nullable().optional(), storageMb: z.number().int().positive().nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(), annualPrice: z.number().nonnegative().max(1e9).nullable().optional(),
});
async function orgOr404(id: string) {
  const o = await prisma.organization.findUnique({ where: { id }, select: { id: true } });
  if (!o) throw new HttpError(404, "tenant_not_found", "المؤسسة غير موجودة", "Tenant not found");
}
ownerRouter.put("/orgs/:id/license", wrap(async (req, res) => {
  await orgOr404(req.params.id);
  const b = licBody.parse(req.body);
  const data = { ...(b.plan !== undefined && { plan: b.plan }), ...(b.features !== undefined && { features: b.features }), ...(b.maxStudents !== undefined && { maxStudents: b.maxStudents }), ...(b.storageMb !== undefined && { storageMb: b.storageMb }), ...(b.expiresAt !== undefined && { expiresAt: b.expiresAt ? new Date(b.expiresAt) : null }), ...(b.annualPrice !== undefined && { annualPrice: b.annualPrice }) };
  const lic = await prisma.license.upsert({ where: { orgId: req.params.id }, update: data, create: { orgId: req.params.id, plan: b.plan ?? "custom", features: b.features ?? [], ...data } });
  await audit(req, { action: "license.updated", orgId: req.params.id, actorType: "owner", targetType: "License", targetId: req.params.id, meta: b });
  res.json(lic);
}));
// تجديد المدة: بيمد من تاريخ الانتهاء لو لسه سارية، ومن النهارده لو منتهية أو من غير تاريخ
ownerRouter.post("/orgs/:id/license/renew", wrap(async (req, res) => {
  await orgOr404(req.params.id);
  const b = z.object({ days: z.number().int().min(1).max(3650) }).parse(req.body);
  const cur = await prisma.license.findUnique({ where: { orgId: req.params.id } });
  if (!cur) throw new HttpError(404, "license_not_found", "لا يوجد ترخيص للمؤسسة", "No license for this tenant");
  const from = cur.expiresAt && cur.expiresAt > new Date() ? cur.expiresAt : new Date();
  const lic = await prisma.license.update({ where: { orgId: req.params.id }, data: { expiresAt: new Date(from.getTime() + b.days * 864e5) } });
  await audit(req, { action: "license.renewed", orgId: req.params.id, actorType: "owner", targetType: "License", targetId: req.params.id, meta: { days: b.days, from: cur.expiresAt, to: lic.expiresAt } });
  res.json(lic);
}));
// تطبيق باقة على مؤسسة: بينسخ الميزات والحدود (من غير ما يلمس تاريخ الانتهاء ولا السعر)
ownerRouter.post("/orgs/:id/license/apply-plan", wrap(async (req, res) => {
  await orgOr404(req.params.id);
  const b = z.object({ planKey: z.string() }).parse(req.body);
  const plan = await prisma.plan.findUnique({ where: { key: b.planKey } });
  if (!plan) throw new HttpError(404, "plan_not_found", "الباقة غير موجودة", "Plan not found");
  const lim = (plan.limits ?? {}) as { maxStudents?: number | null; storageMb?: number | null };
  const data = { plan: plan.key, features: plan.features, ...(lim.maxStudents !== undefined && { maxStudents: lim.maxStudents }), ...(lim.storageMb !== undefined && { storageMb: lim.storageMb }) };
  const lic = await prisma.license.upsert({ where: { orgId: req.params.id }, update: data, create: { orgId: req.params.id, ...data } });
  await audit(req, { action: "license.plan_applied", orgId: req.params.id, actorType: "owner", targetType: "License", targetId: req.params.id, meta: { plan: plan.key } });
  res.json(lic);
}));

// كتالوج مفاتيح الميزات (<منتج>.<snake_case>): للعرض والاختيار في اللوحة. ملحوظة: غير مفروضة على الاستخدام لحد ما التسعير يتحدد.
export const FEATURE_CATALOG = [
  ["lms.core", "النواة (دخول وهيكل وطلاب)"], ["lms.courses", "المقررات والتكليفات والاختبارات"], ["lms.gradebook", "دفتر الدرجات والدرجات النهائية"], ["lms.university", "نظام الجامعة (مقاييس وانتظار)"],
  ["lms.mastery", "الإتقان وأهداف التعلّم"], ["lms.secure_quiz", "الاختبارات الآمنة"], ["lms.ai_assistant", "المساعد الذكي"], ["lms.live_sessions", "الحصص المباشرة"],
  ["lms.gamification", "النقاط والشارات"], ["lms.groups", "المجموعات والمشاريع الجماعية"], ["lms.lost_found", "المفقودات"], ["lms.magazine", "المجلة"], ["lms.mobile", "تطبيق الموبايل"], ["lms.sso", "الدخول الموحد"], ["lms.integration_sms", "التكامل مع SMS"],
] as const;
ownerRouter.get("/features", wrap(async (_req, res) => res.json({ items: FEATURE_CATALOG.map(([key, label]) => ({ key, label })), enforced: ["lms.core"] })));

// ─── الباقات (فاضية بالتصميم: مفيش باقة ولا سعر لحد ما أحمد يقرر) ───
const planBody = z.object({ name: z.string().trim().min(1).max(80), features: z.array(z.string().regex(/^[a-z0-9_]+\.[a-z0-9_]+$/)).default([]), limits: z.object({ maxStudents: z.number().int().positive().nullable().optional(), storageMb: z.number().int().positive().nullable().optional() }).default({}), annualPrice: z.number().nonnegative().max(1e9).nullable().optional(), sortOrder: z.number().int().min(0).max(1000).default(0) });
ownerRouter.get("/plans", wrap(async (_req, res) => res.json(listOf(await prisma.plan.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] })))));
ownerRouter.put("/plans/:key", wrap(async (req, res) => {
  if (!/^[a-z0-9_]{2,40}$/.test(req.params.key)) throw new HttpError(400, "invalid_plan_key", "مفتاح الباقة حروف إنجليزية صغيرة وأرقام وشرطة سفلية", "Plan key: lowercase letters, digits and underscore");
  const b = planBody.parse(req.body);
  const plan = await prisma.plan.upsert({ where: { key: req.params.key }, update: b, create: { key: req.params.key, ...b } });
  await audit(req, { action: "plan.saved", actorType: "owner", targetType: "Plan", targetId: plan.key });
  res.json(plan);
}));
ownerRouter.delete("/plans/:key", wrap(async (req, res) => {
  await prisma.plan.deleteMany({ where: { key: req.params.key } });
  await audit(req, { action: "plan.deleted", actorType: "owner", targetType: "Plan", targetId: req.params.key });
  res.json({ ok: true });
}));

// ─── البيزنس: دخل وتجديدات ومنتهي وتجارب وقليل الاستخدام وتسجيلات ───
ownerRouter.get("/business", wrap(async (_req, res) => {
  const now = new Date();
  const [soonDays, lowUsers, lowDays] = await Promise.all([cfg("business.expiringDays"), cfg("business.lowUsageUsers"), cfg("business.lowUsageDays")]);
  const orgs = await prisma.organization.findMany({ include: { license: true, _count: { select: { users: true } } }, orderBy: { createdAt: "desc" } });
  const active = orgs.filter((o) => o.status === "active");
  const lic = (o: (typeof orgs)[number]) => ({ id: o.id, name: o.name, plan: o.license?.plan ?? null, expiresAt: o.license?.expiresAt ?? null, users: o._count.users });
  const expired = active.filter((o) => o.license?.expiresAt && o.license.expiresAt <= now).map(lic);
  const expiring = active.filter((o) => o.license?.expiresAt && o.license.expiresAt > now && +o.license.expiresAt - +now <= soonDays * 864e5).map(lic).sort((a, b) => +new Date(a.expiresAt!) - +new Date(b.expiresAt!));
  const trials = active.filter((o) => o.license?.plan === "trial").map(lic);
  // نشاط آخر N يوم من سجل التدقيق (تسجيلات الدخول والأفعال)
  const since = new Date(+now - lowDays * 864e5);
  const activeOrgIds = new Set((await prisma.auditLog.groupBy({ by: ["orgId"], where: { at: { gte: since }, orgId: { not: null } } })).map((g) => g.orgId));
  const low = active.filter((o) => o._count.users < lowUsers || !activeOrgIds.has(o.id)).map((o) => ({ ...lic(o), noActivity: !activeOrgIds.has(o.id) }));
  // الدخل: مجموع الأسعار السنوية المسجّلة للتراخيص السارية، حسب عملة المؤسسة. null لو مفيش ولا سعر (التسعير لسه).
  const byCur: Record<string, number> = {};
  for (const o of active) if (o.license?.annualPrice && (!o.license.expiresAt || o.license.expiresAt > now)) byCur[o.currency] = (byCur[o.currency] ?? 0) + Number(o.license.annualPrice);
  const months = new Map<string, number>();
  for (const o of orgs) { const k = o.createdAt.toISOString().slice(0, 7); months.set(k, (months.get(k) ?? 0) + 1); }
  res.json({
    totals: { orgs: orgs.length, active: active.length, suspended: orgs.length - active.length },
    income: Object.keys(byCur).length ? { annualByCurrency: byCur } : null,
    expired, expiring, trials, lowUsage: low,
    signups: [...months.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12).map(([month, count]) => ({ month, count })),
  });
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

// ─── أسرار المزوّدين (ذكاء اصطناعي وإشعارات): مشفّرة بـSECRETS_KEY، وبتظهر آخر 4 حروف بس ───
ownerRouter.get("/secrets", wrap(async (_req, res) => {
  res.json({ locked: secretsLocked(), defs: SECRET_DEFS, items: await secretStatuses() });
}));
const secretName = (n: string) => { if (!isSecretName(n)) throw new HttpError(404, "not_found", "غير موجود", "Not found"); return n; };
ownerRouter.put("/secrets/:name", wrap(async (req, res) => {
  const name = secretName(req.params.name);
  if (secretsLocked()) throw new HttpError(409, "secrets_locked", "حفظ الأسرار مقفول: ضبط SECRETS_KEY في Coolify الأول", "Saving secrets is locked: set SECRETS_KEY in Coolify first");
  const b = z.object({ value: z.string().trim().min(1).max(2000) }).parse(req.body);
  await saveSecret(name, b.value);
  await audit(req, { action: "secret.saved", actorType: "owner", targetType: "Secret", targetId: name }); // الاسم بس مش القيمة
  await configureProviders(); // القناة تتركّب بالسر الجديد فورًا
  res.json({ ok: true });
}));
ownerRouter.delete("/secrets/:name", wrap(async (req, res) => {
  const name = secretName(req.params.name);
  await deleteSecret(name);
  await audit(req, { action: "secret.deleted", actorType: "owner", targetType: "Secret", targetId: name });
  await configureProviders();
  res.json({ ok: true });
}));
// اختبار مزوّد لوحده (حفظ مفتاح ما بيبوظش الباقي): الذكاء الاصطناعي بطلب صغير، وSMTP وTwilio بتحقق اتصال
ownerRouter.post("/secrets/:name/test", wrap(async (req, res) => {
  const name = secretName(req.params.name);
  const def = SECRET_DEFS.find((d) => d.name === name)!;
  if (def.group === "ai") return res.json(await testLlmProvider(def.provider));
  const env = await effectiveEnv();
  try {
    if (def.provider === "smtp") {
      if (!env.SMTP_HOST) return res.json({ ok: false, status: 0, message: "SMTP_HOST مش مضبوط" });
      const nm = (await import("nodemailer")).default;
      await nm.createTransport({ host: env.SMTP_HOST, port: Number(env.SMTP_PORT), secure: env.SMTP_SECURE === "true" || env.SMTP_PORT === "465", auth: { user: env.SMTP_USER, pass: env.SMTP_PASS }, connectionTimeout: 10000 }).verify();
      return res.json({ ok: true, status: 0, message: "الاتصال بخادم البريد نجح" });
    }
    if (def.provider === "twilio") {
      if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN) return res.json({ ok: false, status: 0, message: "TWILIO_ACCOUNT_SID وTWILIO_AUTH_TOKEN مطلوبين" });
      const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env.TWILIO_ACCOUNT_SID)}.json`, { headers: { authorization: "Basic " + Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString("base64") }, signal: AbortSignal.timeout(15000) });
      return res.json({ ok: r.ok, status: r.status, message: r.ok ? "الحساب صالح" : r.status === 401 ? "بيانات الحساب مرفوضة" : "Twilio رد بخطأ " + r.status });
    }
  } catch (e) { return res.json({ ok: false, status: 0, message: `فشل الاتصال: ${String((e as Error).message).replace(/[A-Za-z0-9_\-.]{24,}/g, "…").slice(0, 120)}` }); }
  res.json({ ok: false, status: 0, message: "اختبر القناة بالإرسال التجريبي من تبويب مزوّدي الإشعارات" });
}));

// ─── نظرة عامة: أرقام وتنبيهات أمان وهارد السيرفر واقتراحات المستخدمين وأسئلة المساعد غير المفهومة ───
ownerRouter.get("/overview", wrap(async (_req, res) => {
  const now = new Date(), day = new Date(+now - 864e5), week = new Date(+now - 7 * 864e5);
  const [orgs, schools, users, students, files, failed, failedByOrg, locked, dead, expired, fbNew, unknown, tokens, secrets] = await Promise.all([
    prisma.organization.count(), prisma.school.count(), prisma.user.count({ where: { status: "active", erasedAt: null } }), prisma.user.count({ where: { kind: "student", status: "active", erasedAt: null } }),
    prisma.fileObject.aggregate({ _sum: { sizeBytes: true }, _count: true }),
    prisma.auditLog.count({ where: { action: "auth.login_failed", at: { gte: day } } }),
    prisma.auditLog.groupBy({ by: ["orgId"], where: { action: "auth.login_failed", at: { gte: day } }, _count: { orgId: true }, orderBy: { _count: { orgId: "desc" } }, take: 5 }),
    prisma.user.count({ where: { lockedUntil: { gt: now } } }),
    prisma.integrationOutbox.count({ where: { status: "dead" } }),
    prisma.license.count({ where: { expiresAt: { lte: now } } }),
    prisma.feedback.count({ where: { status: "new" } }), prisma.assistantUnknownQuestion.count({ where: { createdAt: { gte: week } } }),
    prisma.serviceToken.count({ where: { revokedAt: null, expiresAt: { gt: now } } }),
    secretStatuses(),
  ]);
  let disk: { totalBytes: number; freeBytes: number } | null = null;
  try { const st = await (await import("node:fs/promises")).statfs(process.env.UPLOAD_DIR ?? "uploads"); disk = { totalBytes: Number(st.blocks) * Number(st.bsize), freeBytes: Number(st.bavail) * Number(st.bsize) }; } catch { /* مجلد الرفع لسه ماتعملش */ }
  const orgNames = new Map((await prisma.organization.findMany({ where: { id: { in: failedByOrg.map((g) => g.orgId).filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]));
  const newIp = await prisma.auditLog.count({ where: { action: "owner_api.new_ip_seen", at: { gte: week } } });
  res.json({
    totals: { orgs, schools, users, students, files: files._count, storageBytes: files._sum.sizeBytes ?? 0 },
    disk,
    alerts: {
      failedLogins24h: failed, failedByOrg: failedByOrg.map((g) => ({ orgId: g.orgId, name: g.orgId ? orgNames.get(g.orgId) ?? null : null, count: g._count.orgId })),
      lockedAccounts: locked, deadIntegrationEvents: dead, expiredLicenses: expired, serviceTokensActive: tokens, serviceTokenNewIp7d: newIp,
      secretsLocked: secretsLocked(), secretsUndecryptable: secrets.filter((x) => x.state === "undecryptable").length,
    },
    feedbackNew: fbNew, unknownAssistantQuestions7d: unknown,
  });
}));

// ─── اقتراحات ومشاكل المستخدمين ───
ownerRouter.get("/feedback", wrap(async (req, res) => {
  const status = req.query.status === "done" ? "done" : req.query.status === "all" ? undefined : "new";
  const { take, skip } = paging(req, 50);
  const where = status ? { status } : {};
  const [items, total] = await Promise.all([prisma.feedback.findMany({ where, orderBy: { createdAt: "desc" }, take, skip }), prisma.feedback.count({ where })]);
  const orgs = new Map((await prisma.organization.findMany({ where: { id: { in: [...new Set(items.map((i) => i.orgId))] } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]));
  res.json(listOf(items.map((i) => ({ id: i.id, kind: i.kind, message: i.message, status: i.status, createdAt: i.createdAt, org: orgs.get(i.orgId) ?? null })), total));
}));
ownerRouter.put("/feedback/:id", wrap(async (req, res) => {
  const b = z.object({ status: z.enum(["new", "done"]) }).parse(req.body);
  const r = await prisma.feedback.updateMany({ where: { id: req.params.id }, data: { status: b.status } });
  if (!r.count) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  res.json({ ok: true });
}));

// ─── مسؤولو المؤسسات: إعادة تعيين كلمة المرور وإلغاء 2FA وإيقاف ───
const adminUserWhere = { roles: { some: { role: { key: "org_admin" } } }, erasedAt: null };
ownerRouter.get("/admins", wrap(async (req, res) => {
  const q = String(req.query.q ?? "").trim().slice(0, 80);
  const { take, skip } = paging(req, 100);
  const where: any = { ...adminUserWhere, ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }, { org: { name: { contains: q, mode: "insensitive" } } }] } : {}) };
  const [rows, total] = await Promise.all([prisma.user.findMany({ where, select: { id: true, name: true, email: true, status: true, totpEnabled: true, mustChangePw: true, lockedUntil: true, createdAt: true, org: { select: { id: true, name: true, code: true } } }, orderBy: [{ org: { name: "asc" } }, { name: "asc" }], take, skip }), prisma.user.count({ where })]);
  res.json(listOf(rows, total));
}));
async function adminOf(id: string) {
  const u = await prisma.user.findFirst({ where: { id, ...adminUserWhere }, select: { id: true, orgId: true } });
  if (!u) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  return u;
}
ownerRouter.post("/admins/:id/reset-password", wrap(async (req, res) => {
  const u = await adminOf(req.params.id);
  const password = randomToken().slice(0, 14);
  await prisma.$transaction([
    prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(password), mustChangePw: true, failedLogins: 0, lockedUntil: null } }),
    prisma.refreshToken.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: new Date() } }), // الجلسات القديمة تتقفل
  ]);
  await audit(req, { action: "admin.password_reset", orgId: u.orgId, actorType: "owner", targetType: "User", targetId: u.id });
  res.json({ ok: true, temporaryPassword: password }); // بتظهر مرة واحدة
}));
ownerRouter.post("/admins/:id/disable-2fa", wrap(async (req, res) => {
  const u = await adminOf(req.params.id);
  await prisma.user.update({ where: { id: u.id }, data: { totpEnabled: false, totpSecret: null } });
  await audit(req, { action: "admin.2fa_disabled", orgId: u.orgId, actorType: "owner", targetType: "User", targetId: u.id });
  res.json({ ok: true });
}));
ownerRouter.post("/admins/:id/status", wrap(async (req, res) => {
  const u = await adminOf(req.params.id);
  const b = z.object({ status: z.enum(["active", "suspended"]) }).parse(req.body);
  await prisma.user.update({ where: { id: u.id }, data: { status: b.status } });
  if (b.status === "suspended") await prisma.refreshToken.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(req, { action: b.status === "suspended" ? "admin.suspended" : "admin.resumed", orgId: u.orgId, actorType: "owner", targetType: "User", targetId: u.id });
  res.json({ ok: true });
}));

// ─── رسائل المالك لمسؤولي المؤسسات (إشعار داخل المنصة وعلى القنوات المفعّلة) ───
ownerRouter.post("/messages", wrap(async (req, res) => {
  const b = z.object({ subject: z.string().trim().min(2).max(150), body: z.string().trim().min(2).max(3000), orgIds: z.array(z.string()).max(1000).optional() }).parse(req.body);
  const orgs = await prisma.organization.findMany({ where: { status: "active", ...(b.orgIds?.length ? { id: { in: b.orgIds } } : {}) }, select: { id: true } });
  let recipients = 0;
  for (const o of orgs) {
    const ids = (await prisma.user.findMany({ where: { orgId: o.id, status: "active", ...adminUserWhere }, select: { id: true } })).map((u) => u.id);
    if (!ids.length) continue;
    await notify({ orgId: o.id, recipients: ids, type: "owner.message", category: "announcement", title: b.subject, body: b.body, data: {} });
    recipients += ids.length;
  }
  const row = await prisma.ownerMessage.create({ data: { subject: b.subject, body: b.body, orgIds: b.orgIds ?? [], recipients } });
  await audit(req, { action: "owner.message_sent", actorType: "owner", targetType: "OwnerMessage", targetId: row.id, meta: { orgs: orgs.length, recipients } });
  res.status(201).json({ id: row.id, orgs: orgs.length, recipients });
}));
ownerRouter.get("/messages", wrap(async (_req, res) => res.json(listOf(await prisma.ownerMessage.findMany({ orderBy: { createdAt: "desc" }, take: 100 })))));

// ─── السجلات: تراخيص وأمان عبر المؤسسات ───
const AUDIT_KINDS: Record<string, string[]> = {
  license: ["license.", "plan.", "organization."],
  security: ["owner.", "owner_api.", "secret.", "service_token.", "product_link.", "auth.login_failed", "admin.", "privacy."],
};
ownerRouter.get("/audit", wrap(async (req, res) => {
  const kind = String(req.query.kind ?? "all"); const prefixes = AUDIT_KINDS[kind] ?? [...AUDIT_KINDS.license!, ...AUDIT_KINDS.security!];
  const { take, skip } = paging(req, 100);
  const where: any = { OR: prefixes.map((p) => ({ action: { startsWith: p } })), ...(req.query.orgId ? { orgId: String(req.query.orgId) } : {}) };
  const [items, total] = await Promise.all([prisma.auditLog.findMany({ where, orderBy: { at: "desc" }, take, skip, select: { id: true, at: true, orgId: true, action: true, actorType: true, targetType: true, targetId: true, ip: true } }), prisma.auditLog.count({ where })]);
  res.json(listOf(items, total));
}));
