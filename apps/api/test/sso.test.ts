import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { encryptField } from "../src/core/crypto";
import { prisma } from "../src/core/db";
import { clearDiscoveryCache } from "../src/routes/sso";
import { app, auth, makeOrg } from "./helpers";

// مزوّد هوية مزيّف بيطبّق PKCE وسر العميل وكود لمرة واحدة، عشان نتأكد إن الحماية فعلية
const SECRET = "client-secret-123";
async function idp(claims: () => Record<string, unknown>) {
  const codes = new Map<string, { challenge: string; used: boolean; redirect: string }>();
  let base = "";
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url!, base);
    const json = (o: unknown, s = 200) => { res.statusCode = s; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
    if (u.pathname === "/.well-known/openid-configuration") return json({ issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/oidc/token`, userinfo_endpoint: `${base}/oidc/userinfo` });
    if (u.pathname === "/oidc/token") {
      let raw = ""; req.on("data", (c) => (raw += c)); req.on("end", () => {
        const p = new URLSearchParams(raw), basic = Buffer.from((req.headers.authorization ?? "").replace("Basic ", ""), "base64").toString();
        const c = codes.get(p.get("code") ?? "");
        if (basic !== `client-1:${SECRET}` || !c || c.used || p.get("redirect_uri") !== c.redirect) return json({ error: "invalid_grant" }, 400);
        c.used = true;
        if (crypto.createHash("sha256").update(p.get("code_verifier") ?? "").digest("base64url") !== c.challenge) return json({ error: "invalid_grant" }, 400);
        json({ access_token: "at-" + crypto.randomUUID(), token_type: "Bearer", expires_in: 3600 });
      });
      return;
    }
    if (u.pathname === "/oidc/userinfo") return (req.headers.authorization ?? "").startsWith("Bearer at-") ? json(claims()) : json({ error: "invalid_token" }, 401);
    json({}, 404);
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  // المستخدم سجّل دخول عند المزوّد: بيطلع كود مربوط بـchallenge
  const authorize = (location: string) => {
    const u = new URL(location), code = "code-" + crypto.randomUUID();
    codes.set(code, { challenge: u.searchParams.get("code_challenge")!, used: false, redirect: u.searchParams.get("redirect_uri")! });
    return { code, state: u.searchParams.get("state")!, params: u.searchParams };
  };
  return { base, authorize, codes, close: () => srv.close() };
}

async function setup(claims: Record<string, unknown>, linkOver: Record<string, unknown> = {}) {
  const o = await makeOrg("A", "a@a.test");
  const i = await idp(() => ({ sub: "g1", name: "ولي أمر", email: "dad@x.test", sms_org: "sms-org-1", sms_kind: "guardian", sms_children: ["st1"], ...claims }));
  await prisma.productLink.create({ data: { organizationId: o.orgId, product: "sms", externalOrganizationId: "sms-org-1", webhookUrl: i.base + "/e", mode: "live", oidcIssuer: i.base, oidcClientId: "client-1", oidcClientSecretEnc: encryptField(SECRET), ...linkOver } });
  const schoolId = (await prisma.school.findFirstOrThrow({ where: { orgId: o.orgId } })).id;
  const kid = await prisma.user.create({ data: { orgId: o.orgId, schoolId, email: "kid@x.test", name: "ابن", passwordHash: "x", kind: "student", source: "sms", externalId: "st1" } });
  return { o, i, kid, schoolId };
}
// يمشي رحلة الدخول: start ثم الـcallback بنفس الكوكي
async function journey(s: Awaited<ReturnType<typeof setup>>, tamper?: (q: { code: string; state: string }) => { code: string; state: string }) {
  const agent = request.agent(app);
  const st = await agent.get(`/api/auth/sso/start?org=${s.o.code}`);
  expect(st.status).toBe(302);
  const a = s.i.authorize(st.headers.location!);
  const q = tamper ? tamper(a) : a;
  const cb = await agent.get(`/api/auth/sso/callback?code=${q.code}&state=${q.state}`);
  return { st, a, cb, agent };
}
const closers: (() => void)[] = [];
afterEach(() => { closers.splice(0).forEach((c) => c()); clearDiscoveryCache(); });

describe("الدخول الموحد (SMS مزوّد الهوية)", () => {
  it("رحلة كاملة بـPKCE: start ثم callback ثم تذكرة ثم جلسة، وبيتنشأ ولي الأمر ويتربط بابنه", async () => {
    const s = await setup({}); closers.push(s.i.close);
    const { st, a, cb } = await journey(s);
    expect(a.params.get("code_challenge_method")).toBe("S256");
    expect(a.params.get("client_id")).toBe("client-1");
    expect(a.params.get("redirect_uri")).toMatch(/\/api\/auth\/sso\/callback$/);
    expect(String(st.headers["set-cookie"])).toMatch(/lms_sso=.*HttpOnly/i);
    expect(cb.status).toBe(302);
    const ticket = new URL(cb.headers.location!).searchParams.get("ticket")!;
    expect(new URL(cb.headers.location!).pathname).toBe("/sso-complete");
    const u = await prisma.user.findFirstOrThrow({ where: { orgId: s.o.orgId, externalId: "g1" }, select: { id: true, kind: true, source: true, email: true, passwordHash: true } });
    expect([u.kind, u.source, u.email, u.passwordHash]).toEqual(["guardian", "sms", "dad@x.test", "!sms-managed"]);
    expect(await prisma.guardianLink.count({ where: { guardianId: u.id, studentId: s.kid.id } })).toBe(1);
    // التذكرة تتبدّل بجلسة، ومرة واحدة بس
    const ex = await request(app).post("/api/auth/sso/exchange").send({ ticket });
    expect(ex.status).toBe(200);
    expect(String(ex.headers["set-cookie"])).toMatch(/lms_rt=/);
    const me = await request(app).get("/api/auth/me").set(auth(ex.body.accessToken));
    expect([me.body.kind, me.body.id]).toEqual(["guardian", u.id]);
    expect((await request(app).post("/api/auth/sso/exchange").send({ ticket })).status).toBe(401);
    expect(await prisma.auditLog.count({ where: { action: "auth.sso_login" } })).toBe(1);
    // دخول تاني: نفس المستخدم مش نسخة جديدة
    const again = await journey(s);
    expect(again.cb.status).toBe(302);
    expect(await prisma.user.count({ where: { orgId: s.o.orgId, kind: "guardian" } })).toBe(1);
  });

  it("الحماية: state غلط، كود مستخدم قبل كده، verifier مش مطابق، من غير كوكي، كلها ترجع لصفحة الدخول بخطأ ومن غير جلسة", async () => {
    const s = await setup({}); closers.push(s.i.close);
    const errOf = (r: request.Response) => new URL(r.headers.location!).searchParams.get("sso_error");
    expect(errOf((await journey(s, (q) => ({ ...q, state: "tampered" }))).cb)).toBe("sso_invalid_state");
    // المزوّد بيرفض كود اتبدّل قبل كده
    const ok = await journey(s);
    expect(new URL(ok.cb.headers.location!).pathname).toBe("/sso-complete");
    expect(errOf(await ok.agent.get(`/api/auth/sso/callback?code=${ok.a.code}&state=${ok.a.state}`))).toBe("sso_session_expired"); // الكوكي اتمسح
    const replay = await request.agent(app);
    const st = await replay.get(`/api/auth/sso/start?org=${s.o.code}`);
    const a = s.i.authorize(st.headers.location!);
    s.i.codes.get(a.code)!.challenge = "someone-elses-challenge"; // مهاجم بكود مربوط بـPKCE تاني
    expect(errOf(await replay.get(`/api/auth/sso/callback?code=${a.code}&state=${a.state}`))).toBe("sso_token_rejected");
    // من غير كوكي الجلسة
    expect(errOf(await request(app).get(`/api/auth/sso/callback?code=x&state=y`))).toBe("sso_session_expired");
    // المستخدم الوحيد اللي اتنشأ هو من الرحلة الناجحة
    expect(await prisma.user.count({ where: { orgId: s.o.orgId, kind: "guardian" } })).toBe(1);
    expect(await prisma.ssoTicket.count()).toBe(1);
  });

  it("مؤسسة تانية، ونوع غير ولي الأمر، وحساب موقوف، ومؤسسة من غير دخول موحد: مرفوضين", async () => {
    const errOf = (r: request.Response) => new URL(r.headers.location!).searchParams.get("sso_error");
    const a = await setup({ sms_org: "other-org" }); closers.push(a.i.close);
    expect(errOf((await journey(a)).cb)).toBe("sso_wrong_organization");
    const b = await setup({ sms_kind: "school_admin" }); closers.push(b.i.close);
    expect(errOf((await journey(b)).cb)).toBe("sso_kind_not_supported");
    expect(await prisma.user.count({ where: { orgId: b.o.orgId, kind: "guardian" } })).toBe(0);
    const c = await setup({}); closers.push(c.i.close);
    await prisma.user.create({ data: { orgId: c.o.orgId, email: "x@x.test", name: "موقوف", passwordHash: "x", kind: "guardian", source: "sms", externalId: "g1", status: "suspended" } });
    expect(errOf((await journey(c)).cb)).toBe("sso_account_suspended");
    const d = await makeOrg("D", "d@d.test");
    const st = await request(app).get(`/api/auth/sso/start?org=${d.code}`);
    expect([st.status, errOf(st)]).toEqual([302, "sso_not_available"]);
    expect(errOf(await request(app).get("/api/auth/sso/start?org=NOPE1234"))).toBe("sso_not_available");
  });

  it("المالك بيسجّل عميل الدخول الموحد بسر مشفّر لا يرجع في أي رد", async () => {
    const { ownerToken } = await import("./helpers");
    const ot = await ownerToken();
    const o = await makeOrg("A", "a@a.test");
    const r = await request(app).post("/api/owner/panel/product-links").set(auth(ot)).send({ organizationId: o.orgId, product: "sms", externalOrganizationId: "s1", webhookUrl: "https://sms.example.com/api/integration/v1/events", oidcIssuer: "https://sms.example.com", oidcClientId: "lms", oidcClientSecret: "super-secret-value" });
    expect(r.status).toBe(201);
    expect(JSON.stringify(r.body)).not.toContain("super-secret-value");
    expect(r.body).toMatchObject({ hasOidc: true });
    expect(JSON.stringify((await request(app).get("/api/owner/panel/product-links").set(auth(ot))).body)).not.toMatch(/oidcClientSecretEnc|super-secret/);
    expect((await prisma.productLink.findFirstOrThrow({ where: { organizationId: o.orgId } })).oidcClientSecretEnc).not.toContain("super-secret");
  });
});
