import { assertNotHeld } from "../services/accessHold";
import { Router } from "express";
import { z } from "zod";
import { t } from "@lms/shared";
import { audit } from "../core/audit";
import { isProd, REFRESH_COOKIE } from "../core/config";
import { cfg } from "../core/settingsRegistry";
import { prisma } from "../core/db";
import { authUser, HttpError, requireCsrfHeader } from "../core/middleware";
import { nudge, notify } from "../services/notifications/engine";
import { renderTemplate } from "../services/notifications/templates";
import { checkTotp, hashPassword, newTotpSecret, randomToken, sha256, signAccess, verifyPassword } from "../core/security";

export const authRouter = Router();
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);

// المتصفح: الـrefresh في كوكي httpOnly بس (JS مش بيشوفه). تطبيقات الموبايل بتبعت x-client: native وبتاخده في الرد.
export async function issueTokens(req: any, res: any, userId: string) {
  const refresh = randomToken();
  // مدد الجلسة من إعدادات المنصة (لوحة المالك)
  const [refreshDays, accessMin] = await Promise.all([cfg("auth.refreshTokenDays"), cfg("auth.accessTokenMinutes")]);
  await prisma.refreshToken.create({
    data: { userId, tokenHash: sha256(refresh), expiresAt: new Date(Date.now() + refreshDays * 864e5) },
  });
  res.cookie(REFRESH_COOKIE, refresh, { httpOnly: true, sameSite: "strict", secure: isProd(), path: "/api/auth", maxAge: refreshDays * 864e5 });
  const native = req.header("x-client") === "native";
  return { accessToken: signAccess({ sub: userId, kind: "user" }, accessMin * 60), ...(native ? { refreshToken: refresh } : {}) };
}

// الدخول بالكود القصير (أو المعرّف القديم)
async function resolveOrgId(codeOrId: string): Promise<string | null> {
  const o = await prisma.organization.findFirst({
    where: { OR: [{ code: codeOrId.trim().toUpperCase() }, { id: codeOrId.trim() }] },
    select: { id: true },
  });
  return o?.id ?? null;
}

const loginBody = z.object({ orgId: z.string(), email: z.string().email(), password: z.string().min(1), totp: z.string().optional() });

authRouter.post("/login", wrap(async (req, res) => {
  const b = loginBody.parse(req.body);
  const bad = new HttpError(401, "invalid_credentials", "بيانات الدخول غير صحيحة", "Invalid credentials");
  const orgId = await resolveOrgId(b.orgId);
  const u = orgId ? await prisma.user.findUnique({
    where: { orgId_email: { orgId, email: b.email.toLowerCase() } },
    select: { id: true, orgId: true, kind: true, status: true, passwordHash: true, totpSecret: true, totpEnabled: true, failedLogins: true, lockedUntil: true, mustChangePw: true },
  }) : null;
  if (!u || u.status !== "active") throw bad;
  if (u.lockedUntil && u.lockedUntil > new Date())
    throw new HttpError(429, "account_locked", "الحساب مقفل مؤقتًا، حاول لاحقًا", "Account temporarily locked");
  const ok = await verifyPassword(u.passwordHash, b.password);
  if (!ok) {
    const failed = u.failedLogins + 1;
    const [maxFailed, lockMin] = await Promise.all([cfg("auth.maxFailedLogins"), cfg("auth.lockoutMinutes")]);
    // القفل في قاعدة البيانات مش الذاكرة عشان ما يتصفّرش مع النشر
    await prisma.user.update({
      where: { id: u.id },
      data: failed >= maxFailed
        ? { failedLogins: 0, lockedUntil: new Date(Date.now() + lockMin * 60000) }
        : { failedLogins: failed },
    });
    await audit(req, { action: "auth.login_failed", orgId: u.orgId, actorId: u.id });
    throw bad;
  }
  if (u.totpEnabled && !(b.totp && u.totpSecret && checkTotp(u.totpSecret, b.totp)))
    throw new HttpError(401, "two_factor_invalid", "رمز التحقق مطلوب أو غير صحيح", "2FA code required or invalid");
  await prisma.user.update({ where: { id: u.id }, data: { failedLogins: 0, lockedUntil: null } });
  await assertNotHeld(u); // بعد التحقق من كلمة السر عشان ما نكشفش حالة الحساب لغير صاحبه
  await audit(req, { action: "auth.login", orgId: u.orgId, actorId: u.id });
  res.json({ ...(await issueTokens(req, res, u.id)), mustChangePassword: u.mustChangePw });
}));

// تجديد مع تدوير: القديم يتلغي، ولو اتستخدم مرتين نلغي كل جلسات المستخدم (سرقة محتملة)
authRouter.post("/refresh", wrap(async (req, res) => {
  const bad = new HttpError(401, "invalid_session", "جلسة غير صالحة", "Invalid session");
  const body = z.object({ refreshToken: z.string().optional() }).parse(req.body ?? {});
  let refreshToken = body.refreshToken;
  if (!refreshToken) {
    refreshToken = req.cookies?.[REFRESH_COOKIE];
    if (!refreshToken) throw bad;
    requireCsrfHeader(req); // مصدره كوكي فلازم ترويسة CSRF
  }
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) } });
  if (!row) throw bad;
  if (row.revokedAt) {
    await prisma.refreshToken.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    throw bad;
  }
  if (row.expiresAt < new Date()) throw bad;
  const claimed = await prisma.refreshToken.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (claimed.count !== 1) throw bad;
  const owner = await prisma.user.findUnique({ where: { id: row.userId }, select: { id: true, orgId: true, kind: true } });
  if (owner) await assertNotHeld(owner);
  res.json(await issueTokens(req, res, row.userId));
}));

authRouter.post("/logout", wrap(async (req, res) => {
  const body = z.object({ refreshToken: z.string().optional() }).parse(req.body ?? {});
  const refreshToken = body.refreshToken ?? req.cookies?.[REFRESH_COOKIE];
  if (refreshToken) await prisma.refreshToken.updateMany({ where: { tokenHash: sha256(refreshToken), revokedAt: null }, data: { revokedAt: new Date() } });
  res.clearCookie(REFRESH_COOKIE, { path: "/api/auth" });
  res.json({ ok: true });
}));

// نفس الرد دايمًا عشان ما نكشفش مين عنده حساب. التسليم بالبريد بيتوصّل في مرحلة الإشعارات.
authRouter.post("/forgot", wrap(async (req, res) => {
  const b = z.object({ orgId: z.string(), email: z.string().email() }).parse(req.body);
  const orgId = await resolveOrgId(b.orgId);
  const u = orgId ? await prisma.user.findUnique({ where: { orgId_email: { orgId, email: b.email.toLowerCase() } } }) : null;
  let devToken: string | undefined;
  if (u && u.status === "active") {
    const token = randomToken();
    await prisma.passwordReset.create({ data: { userId: u.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3600e3) } });
    await audit(req, { action: "auth.reset_requested", orgId: u.orgId, actorId: u.id });
    // الرابط بيوصل بالبريد عن طريق محرك الإشعارات (سجل تسليم وإعادة محاولة). رسائل الحساب مبتتأجلش ومبتتكتمش.
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: u.orgId }, select: { code: true } });
    const link = `${process.env.APP_URL ?? "http://localhost:3000"}/reset-password?org=${org.code}&token=${token}`;
    const msg = renderTemplate("account.password_reset", { link }, u.locale as "ar" | "en");
    await notify({ orgId: u.orgId, recipients: [u.id], type: "account.password_reset", category: msg.category, title: msg.title, body: msg.body, inApp: msg.inApp, channels: ["email"] });
    nudge();
    if (process.env.NODE_ENV === "test") devToken = token;
  }
  res.json({ ok: true, ...(devToken ? { devToken } : {}) });
}));

authRouter.post("/reset", wrap(async (req, res) => {
  const b = z.object({ token: z.string(), password: z.string().min(10) }).parse(req.body);
  const row = await prisma.passwordReset.findUnique({ where: { tokenHash: sha256(b.token) } });
  if (!row || row.usedAt || row.expiresAt < new Date())
    throw new HttpError(400, "invalid_or_expired_link", "الرابط غير صالح أو منتهي", "Link invalid or expired");
  const claimed = await prisma.passwordReset.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (claimed.count !== 1) throw new HttpError(400, "invalid_or_expired_link", "الرابط غير صالح أو منتهي", "Link invalid or expired");
  await prisma.user.update({ where: { id: row.userId }, data: { passwordHash: await hashPassword(b.password), mustChangePw: false, failedLogins: 0, lockedUntil: null } });
  await prisma.refreshToken.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(req, { action: "auth.password_reset_completed", actorId: row.userId });
  res.json({ ok: true });
}));

authRouter.post("/2fa/setup", authUser, wrap(async (req, res) => {
  const secret = newTotpSecret();
  await prisma.user.update({ where: { id: req.user!.id }, data: { totpSecret: secret, totpEnabled: false } });
  res.json({ secret, otpauth: `otpauth://totp/LMS:${req.user!.id}?secret=${secret}&issuer=LMS` });
}));

authRouter.post("/2fa/enable", authUser, wrap(async (req, res) => {
  const { code } = z.object({ code: z.string() }).parse(req.body);
  const u = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, totpSecret: true } });
  if (!u?.totpSecret || !checkTotp(u.totpSecret, code))
    throw new HttpError(400, "invalid_code", "الرمز غير صحيح", "Invalid code");
  await prisma.user.update({ where: { id: u.id }, data: { totpEnabled: true } });
  await audit(req, { action: "auth.2fa_enabled" });
  res.json({ ok: true });
}));

authRouter.get("/me", authUser, (req, res) => {
  const u = req.user!;
  res.json({ id: u.id, orgId: u.orgId, schoolId: u.schoolId, permissions: [...u.permissions], locale: u.locale, kind: u.kind, mustChangePassword: u.mustChangePw });
});

// تغيير كلمة المرور: بيلغي كل الجلسات القديمة وبيرجّع جلسة جديدة
authRouter.post("/change-password", authUser, wrap(async (req, res) => {
  const b = z.object({ current: z.string(), next: z.string().min(10) }).parse(req.body);
  const u = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, passwordHash: true } });
  if (!u || !(await verifyPassword(u.passwordHash, b.current)) || b.current === b.next)
    throw new HttpError(400, "invalid_password_change", "كلمة المرور الحالية غير صحيحة أو الجديدة مطابقة لها", "Current password invalid or new one is the same");
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(b.next), mustChangePw: false } });
  await prisma.refreshToken.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(req, { action: "auth.password_changed" });
  res.json(await issueTokens(req, res, u.id));
}));
