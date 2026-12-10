import { authenticator } from "otplib";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { app, auth, makeOrg, OWNER, ownerToken } from "./helpers";

const setCookie = (r: request.Response) => ((r.headers["set-cookie"] as unknown as string[]) ?? []);

describe("كلمة المرور المؤقتة وكود المؤسسة", () => {
  it("الدخول بالكود القصير يشتغل، والمستخدم الجديد مقفول لحد ما يغيّر كلمة المرور", async () => {
    const tok = await ownerToken();
    const c = await request(app).post("/api/owner/panel/orgs").set(auth(tok)).send({ name: "Org Code", adminEmail: "a@a.test", adminName: "Admin" });
    expect(c.body.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    // الكود بحروف صغيرة وبمسافات كمان
    const login = await request(app).post("/api/auth/login").send({ orgId: ` ${c.body.code.toLowerCase()} `, email: "a@a.test", password: c.body.initialPassword });
    expect(login.status).toBe(200);
    expect(login.body.mustChangePassword).toBe(true);
    const t = login.body.accessToken;
    expect((await request(app).get("/api/admin/users").set(auth(t))).status).toBe(403);
    expect((await request(app).get("/api/auth/me").set(auth(t))).body.mustChangePassword).toBe(true);
    // كلمة المرور الجديدة نفس القديمة أو الحالية غلط
    expect((await request(app).post("/api/auth/change-password").set(auth(t)).send({ current: c.body.initialPassword, next: c.body.initialPassword })).status).toBe(400);
    expect((await request(app).post("/api/auth/change-password").set(auth(t)).send({ current: "wrong-password-1", next: "Brand-new-pass-1" })).status).toBe(400);
    const ok = await request(app).post("/api/auth/change-password").set(auth(t)).send({ current: c.body.initialPassword, next: "Brand-new-pass-1" });
    expect(ok.status).toBe(200);
    expect((await request(app).get("/api/admin/users").set(auth(ok.body.accessToken))).status).toBe(200);
    // التوكن القديم لسه صالح كـJWT لكن الجلسات القديمة اتلغت، والكلمة القديمة مبقتش تشتغل
    expect((await request(app).post("/api/auth/login").send({ orgId: c.body.code, email: "a@a.test", password: c.body.initialPassword })).status).toBe(401);
  });

  it("كود غلط = نفس رسالة الخطأ العامة", async () => {
    const o = await makeOrg("A", "a@a.test");
    const bad = await request(app).post("/api/auth/login").send({ orgId: "ZZZZZZZZ", email: "a@a.test", password: o.password });
    const bad2 = await request(app).post("/api/auth/login").send({ orgId: o.code, email: "a@a.test", password: "wrong" });
    expect(bad.status).toBe(401);
    expect(bad.body.error).toEqual(bad2.body.error);
  });
});

describe("كوكي الجلسة", () => {
  it("المتصفح: الـrefresh في كوكي httpOnly Strict ومش في الرد، والتجديد من الكوكي بيطلب ترويسة CSRF", async () => {
    const o = await makeOrg("A", "a@a.test");
    const agent = request.agent(app);
    const login = await agent.post("/api/auth/login").send({ orgId: o.code, email: "a@a.test", password: o.password });
    expect(login.status).toBe(200);
    expect(login.body.refreshToken).toBeUndefined();
    const ck = setCookie(login).find((c) => c.startsWith("lms_rt="))!;
    expect(ck).toMatch(/HttpOnly/i);
    expect(ck).toMatch(/SameSite=Strict/i);
    expect(ck).toMatch(/Path=\/api\/auth/);
    // من غير ترويسة = مرفوض
    expect((await agent.post("/api/auth/refresh").send({})).status).toBe(403);
    const r = await agent.post("/api/auth/refresh").set("x-requested-with", "lms").send({});
    expect(r.status).toBe(200);
    expect(r.body.accessToken).toBeTruthy();
    // لو التوكن اتغيّر (تدوير)، القديم مبقاش يشتغل
    const stale = request(app).post("/api/auth/refresh").set("x-requested-with", "lms").set("Cookie", ck.split(";")[0]!).send({});
    expect((await stale).status).toBe(401);
    // خروج بيمسح الكوكي
    const out = await agent.post("/api/auth/logout").send({});
    expect(setCookie(out).find((c) => c.startsWith("lms_rt="))).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it("المالك: جلسة في كوكي httpOnly، وأي تعديل بالكوكي من غير ترويسة CSRF مرفوض", async () => {
    await ownerToken();
    const agent = request.agent(app);
    // نعدّي على 2FA (الحساب اتفعّل في ownerToken بسر مش معروف هنا)، فنفعّل من جديد
    const { prisma } = await import("../src/core/db");
    await prisma.platformAdmin.updateMany({ data: { totpEnabled: false, totpSecret: null } });
    const first = await agent.post("/api/owner/panel/login").send(OWNER);
    const setup = await request(app).post("/api/owner/panel/2fa/setup").set(auth(first.body.setupToken));
    await request(app).post("/api/owner/panel/2fa/enable").set(auth(first.body.setupToken)).send({ code: authenticator.generate(setup.body.secret) });
    const login = await agent.post("/api/owner/panel/login").send({ ...OWNER, totp: authenticator.generate(setup.body.secret) });
    const ck = setCookie(login).find((c) => c.startsWith("lms_owner="))!;
    expect(ck).toMatch(/HttpOnly/i);
    expect(ck).toMatch(/SameSite=Strict/i);
    // قراءة بالكوكي شغالة، وكتابة من غير الترويسة مرفوضة
    expect((await agent.get("/api/owner/panel/me")).status).toBe(200);
    expect((await agent.post("/api/owner/panel/orgs").send({ name: "Org X", adminEmail: "x@x.test", adminName: "XX" })).status).toBe(403);
    expect((await agent.post("/api/owner/panel/orgs").set("x-requested-with", "lms").send({ name: "Org X", adminEmail: "x@x.test", adminName: "XX" })).status).toBe(201);
    await agent.post("/api/owner/panel/logout").set("x-requested-with", "lms").send({});
    expect((await request(app).get("/api/owner/panel/me")).status).toBe(401);
  });
});
