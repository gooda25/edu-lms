import crypto from "node:crypto";
import { Router } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { audit } from "../core/audit";
import { decryptField } from "../core/crypto";
import { jwtSecret, isProd } from "../core/config";
import { prisma } from "../core/db";
import { HttpError } from "../core/middleware";
import { assertSafeWebhookUrl } from "../core/safeUrl";
import { randomToken, sha256 } from "../core/security";
import { issueTokens } from "./auth";

// الدخول الموحد: SMS هو مزوّد الهوية (OIDC)، وLMS عميل. Authorization Code + PKCE S256.
// المتصفح بيرجع من SMS لصفحة callback، والـcallback بيعمل تذكرة لمرة واحدة، وصفحة الويب بتبدّلها بجلسة من نفس الموقع
// (عشان كوكي الجلسة SameSite=Strict مينفعش يتحدد من تنقّل جاي من موقع تاني).
export const ssoRouter = Router();
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const COOKIE = "lms_sso";
const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
const redirectUri = () => `${appUrl()}/api/auth/sso/callback`;
const fail = (res: any, code: string) => res.redirect(302, `${appUrl()}/login?sso_error=${encodeURIComponent(code)}`);
const b64 = (b: Buffer) => b.toString("base64url");
// مفتاح مشتق لجلسة الدخول الموحد عشان مايتخلطش بتوكنات الدخول العادية
const key = () => crypto.createHash("sha256").update("sso-session:" + jwtSecret()).digest("hex");

type Discovery = { issuer: string; authorization_endpoint: string; token_endpoint: string; userinfo_endpoint: string };
const cache = new Map<string, { at: number; d: Discovery }>();
export const clearDiscoveryCache = () => cache.clear();

async function discover(issuer: string): Promise<Discovery> {
  const hit = cache.get(issuer);
  if (hit && Date.now() - hit.at < 600_000) return hit.d;
  await assertSafeWebhookUrl(issuer);
  const r = await fetch(`${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`, { redirect: "manual", signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error("discovery_failed");
  const d = (await r.json()) as Discovery;
  if (d.issuer?.replace(/\/$/, "") !== issuer.replace(/\/$/, "")) throw new Error("issuer_mismatch");
  for (const u of [d.authorization_endpoint, d.token_endpoint, d.userinfo_endpoint]) { if (typeof u !== "string") throw new Error("discovery_incomplete"); }
  await Promise.all([assertSafeWebhookUrl(d.token_endpoint), assertSafeWebhookUrl(d.userinfo_endpoint)]);
  cache.set(issuer, { at: Date.now(), d });
  return d;
}

async function linkOf(orgCode: string) {
  const org = await prisma.organization.findFirst({ where: { code: orgCode.trim().toUpperCase(), status: "active" }, select: { id: true } });
  if (!org) return null;
  const l = await prisma.productLink.findFirst({ where: { organizationId: org.id, product: "sms", status: "active", mode: "live", oidcIssuer: { not: null }, oidcClientId: { not: null }, oidcClientSecretEnc: { not: null } } });
  return l;
}

ssoRouter.get("/start", wrap(async (req, res) => {
  const link = typeof req.query.org === "string" ? await linkOf(req.query.org) : null;
  if (!link) return fail(res, "sso_not_available");
  let d: Discovery;
  try { d = await discover(link.oidcIssuer!); } catch { return fail(res, "sso_unavailable"); }
  const state = randomToken(), nonce = randomToken(), verifier = b64(crypto.randomBytes(48));
  const challenge = b64(crypto.createHash("sha256").update(verifier).digest());
  const ticket = jwt.sign({ s: state, v: verifier, l: link.id }, key(), { expiresIn: "10m" });
  res.cookie(COOKIE, ticket, { httpOnly: true, sameSite: "lax", secure: isProd(), path: "/api/auth/sso", maxAge: 600_000 });
  const u = new URL(d.authorization_endpoint);
  for (const [k, v] of Object.entries({ response_type: "code", client_id: link.oidcClientId!, redirect_uri: redirectUri(), scope: "openid profile email", state, nonce, code_challenge: challenge, code_challenge_method: "S256" })) u.searchParams.set(k, v);
  res.redirect(302, u.toString());
}));

ssoRouter.get("/callback", wrap(async (req, res) => {
  let sess: { s: string; v: string; l: string };
  try { sess = jwt.verify(String(req.cookies?.[COOKIE] ?? ""), key()) as typeof sess; } catch { return fail(res, "sso_session_expired"); }
  res.clearCookie(COOKIE, { path: "/api/auth/sso" });
  const code = typeof req.query.code === "string" ? req.query.code : "";
  if (req.query.error || !code || typeof req.query.state !== "string" || !crypto.timingSafeEqual(Buffer.from(sha256(req.query.state)), Buffer.from(sha256(sess.s)))) return fail(res, req.query.error ? "sso_denied" : "sso_invalid_state");
  const link = await prisma.productLink.findFirst({ where: { id: sess.l, product: "sms", status: "active", mode: "live" } });
  if (!link?.oidcIssuer || !link.oidcClientId || !link.oidcClientSecretEnc) return fail(res, "sso_not_available");
  let claims: Record<string, any>;
  try {
    const d = await discover(link.oidcIssuer);
    const tok = await fetch(d.token_endpoint, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(10000),
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: "Basic " + Buffer.from(`${encodeURIComponent(link.oidcClientId)}:${encodeURIComponent(decryptField(link.oidcClientSecretEnc))}`).toString("base64") },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri(), code_verifier: sess.v }) });
    if (!tok.ok) return fail(res, "sso_token_rejected");
    const access = ((await tok.json()) as { access_token?: string }).access_token;
    if (!access) return fail(res, "sso_token_rejected");
    // المطالبات من userinfo بالـaccess token مباشرة من المزوّد عبر TLS (من غير الاعتماد على id_token)
    const ui = await fetch(d.userinfo_endpoint, { redirect: "manual", signal: AbortSignal.timeout(10000), headers: { authorization: `Bearer ${access}` } });
    if (!ui.ok) return fail(res, "sso_userinfo_failed");
    claims = (await ui.json()) as Record<string, any>;
  } catch { return fail(res, "sso_unavailable"); }
  const sub = typeof claims.sub === "string" ? claims.sub : "";
  // لازم المستخدم يتبع نفس المؤسسة المربوطة. ولي الأمر بس هو اللي بيدخل بالدخول الموحد دلوقتي.
  if (!sub || claims.sms_org !== link.externalOrganizationId) return fail(res, "sso_wrong_organization");
  if (claims.sms_kind !== "guardian") return fail(res, "sso_kind_not_supported");
  let user = await prisma.user.findFirst({ where: { orgId: link.organizationId, source: "sms", kind: "guardian", externalId: sub } });
  if (!user) {
    const name = typeof claims.name === "string" ? claims.name.trim().slice(0, 120) : "";
    if (!name) return fail(res, "sso_profile_incomplete");
    const wanted = typeof claims.email === "string" ? claims.email.toLowerCase() : "";
    const clash = wanted ? await prisma.user.findUnique({ where: { orgId_email: { orgId: link.organizationId, email: wanted } }, select: { id: true } }) : null;
    const role = await prisma.role.findFirst({ where: { orgId: link.organizationId, key: "guardian" }, select: { id: true } });
    user = await prisma.$transaction(async (tx) => {
      const nu = await tx.user.create({ data: { orgId: link.organizationId, schoolId: link.schoolId, email: wanted && !clash ? wanted : `sms-${sub}@noreply.invalid`, name, passwordHash: "!sms-managed", kind: "guardian", source: "sms", externalId: sub, locale: claims.locale === "en" ? "en" : "ar" } });
      if (role) await tx.userRole.create({ data: { userId: nu.id, roleId: role.id } });
      return nu;
    });
  }
  if (user.status !== "active") return fail(res, "sso_account_suspended");
  // ربط الأبناء المعروفين عندنا (اللي لسه ماوصلوش هيتربطوا بحدث guardian.linked)
  const kids = Array.isArray(claims.sms_children) ? (claims.sms_children as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 50) : [];
  if (kids.length) {
    const students = await prisma.user.findMany({ where: { orgId: link.organizationId, source: "sms", kind: "student", externalId: { in: kids } }, select: { id: true } });
    for (const s of students) await prisma.guardianLink.upsert({ where: { guardianId_studentId: { guardianId: user.id, studentId: s.id } }, update: {}, create: { guardianId: user.id, studentId: s.id, relation: "other" } });
  }
  const token = randomToken();
  await prisma.ssoTicket.create({ data: { tokenHash: sha256(token), userId: user.id, expiresAt: new Date(Date.now() + 60_000) } });
  await audit(req, { action: "auth.sso_login", orgId: link.organizationId, actorId: user.id, targetType: "User", targetId: user.id });
  res.redirect(302, `${appUrl()}/sso-complete?ticket=${encodeURIComponent(token)}`);
}));

// بيتنادى من صفحة الويب (نفس الموقع): بيبدّل التذكرة بجلسة عادية
ssoRouter.post("/exchange", wrap(async (req, res) => {
  const { ticket } = z.object({ ticket: z.string().min(20).max(200) }).parse(req.body);
  const bad = new HttpError(401, "invalid_ticket", "تذكرة الدخول غير صالحة أو منتهية", "Sign-in ticket is invalid or expired");
  const row = await prisma.ssoTicket.findUnique({ where: { tokenHash: sha256(ticket) } });
  if (!row || row.usedAt || row.expiresAt < new Date()) throw bad;
  const claimed = await prisma.ssoTicket.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (claimed.count !== 1) throw bad;
  const u = await prisma.user.findUnique({ where: { id: row.userId }, select: { id: true, status: true } });
  if (!u || u.status !== "active") throw bad;
  res.json(await issueTokens(req, res, u.id));
}));
