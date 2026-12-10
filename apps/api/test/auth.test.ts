import { authenticator } from "otplib";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth, makeOrg } from "./helpers";

describe("الدخول والجلسات", () => {
  it("دخول صحيح وغلط، والرد الغلط عام", async () => {
    const o = await makeOrg("A", "a@a.test");
    const bad = await request(app).post("/api/auth/login").send({ orgId: o.orgId, email: "a@a.test", password: "wrong" });
    expect(bad.status).toBe(401);
    const none = await request(app).post("/api/auth/login").send({ orgId: o.orgId, email: "nobody@a.test", password: "x" });
    expect(none.status).toBe(401);
    expect(none.body.error).toEqual(bad.body.error);
    expect(bad.body.error).toMatchObject({ code: "invalid_credentials" });
    expect(typeof bad.body.error.ar).toBe("string");
    expect(typeof bad.body.error.en).toBe("string");
    const me = await request(app).get("/api/auth/me").set(auth(o.token));
    expect(me.status).toBe(200);
  });

  it("القفل بعد 5 محاولات محفوظ في قاعدة البيانات", async () => {
    const o = await makeOrg("A", "a@a.test");
    for (let i = 0; i < 5; i++) await request(app).post("/api/auth/login").send({ orgId: o.orgId, email: "a@a.test", password: "bad" });
    const r = await request(app).post("/api/auth/login").send({ orgId: o.orgId, email: "a@a.test", password: o.password });
    expect(r.status).toBe(429);
    const u = await prisma.user.findFirst({ where: { orgId: o.orgId } });
    expect(u?.lockedUntil).not.toBeNull();
  });

  it("تدوير التوكن: الاستخدام الثاني للقديم يلغي كل الجلسات", async () => {
    const o = await makeOrg("A", "a@a.test");
    const r1 = await request(app).post("/api/auth/refresh").send({ refreshToken: o.refresh });
    expect(r1.status).toBe(200);
    const reuse = await request(app).post("/api/auth/refresh").send({ refreshToken: o.refresh });
    expect(reuse.status).toBe(401);
    const r2 = await request(app).post("/api/auth/refresh").send({ refreshToken: r1.body.refreshToken });
    expect(r2.status).toBe(401);
  });

  it("نسيت كلمة المرور: التوكن يشتغل مرة واحدة وبيلغي الجلسات", async () => {
    const o = await makeOrg("A", "a@a.test");
    const f = await request(app).post("/api/auth/forgot").send({ orgId: o.orgId, email: "a@a.test" });
    const ghost = await request(app).post("/api/auth/forgot").send({ orgId: o.orgId, email: "ghost@a.test" });
    expect(ghost.body.devToken).toBeUndefined();
    expect(f.body.ok && ghost.body.ok).toBe(true);
    const ok = await request(app).post("/api/auth/reset").send({ token: f.body.devToken, password: "brand-new-pass-1" });
    expect(ok.status).toBe(200);
    const again = await request(app).post("/api/auth/reset").send({ token: f.body.devToken, password: "another-pass-123" });
    expect(again.status).toBe(400);
    expect((await request(app).post("/api/auth/refresh").send({ refreshToken: o.refresh })).status).toBe(401);
    expect((await request(app).post("/api/auth/login").send({ orgId: o.orgId, email: "a@a.test", password: "brand-new-pass-1" })).status).toBe(200);
  });

  it("2FA: بعد التفعيل الدخول بدون رمز مرفوض", async () => {
    const o = await makeOrg("A", "a@a.test");
    const s = await request(app).post("/api/auth/2fa/setup").set(auth(o.token));
    const en = await request(app).post("/api/auth/2fa/enable").set(auth(o.token)).send({ code: authenticator.generate(s.body.secret) });
    expect(en.status).toBe(200);
    const no = await request(app).post("/api/auth/login").send({ orgId: o.orgId, email: "a@a.test", password: o.password });
    expect(no.status).toBe(401);
    const yes = await request(app).post("/api/auth/login").send({ orgId: o.orgId, email: "a@a.test", password: o.password, totp: authenticator.generate(s.body.secret) });
    expect(yes.status).toBe(200);
  });

  it("مؤسسة موقوفة: التوكن القديم يتوقف", async () => {
    const o = await makeOrg("A", "a@a.test");
    await prisma.organization.update({ where: { id: o.orgId }, data: { status: "suspended" } });
    expect((await request(app).get("/api/auth/me").set(auth(o.token))).status).toBe(401);
  });

  it("الأعمدة السرية ماتطلعش في أي رد", async () => {
    const o = await makeOrg("A", "a@a.test");
    const r = await request(app).get("/api/admin/users").set(auth(o.token));
    expect(JSON.stringify(r.body)).not.toMatch(/passwordHash|totpSecret/);
  });
});
