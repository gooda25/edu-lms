import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth, makeOrg, ownerToken } from "./helpers";

const O = (t: string, method: "get" | "post" | "put" | "delete", path: string, body?: object) => (request(app) as any)[method](`/api/owner/panel${path}`).set(auth(t)).send(body);

describe("لوحة المالك: نظرة عامة ومسؤولون ورسائل وسجلات وأمان", () => {
  it("نظرة عامة: أرقام وتنبيهات من غير أسرار، واقتراحات المستخدمين من المستخدم للمالك", async () => {
    const t = await ownerToken(); const o = await makeOrg("A", "a@a.test");
    const login = await request(app).post("/api/auth/login").send({ orgId: o.code, email: "a@a.test", password: "wrong-pass-1" });
    expect(login.status).toBe(401);
    const ov = (await O(t, "get", "/overview")).body;
    expect(ov.totals.orgs).toBe(1);
    expect(ov.alerts.failedLogins24h).toBeGreaterThanOrEqual(1);
    expect(ov.alerts.secretsLocked).toBe(true); // من غير SECRETS_KEY في الاختبار
    expect(ov.disk === null || ov.disk.totalBytes > 0).toBe(true);
    expect(JSON.stringify(ov)).not.toMatch(/passwordHash|totpSecret/);
    // ملاحظة من مستخدم
    const f = (body: object) => request(app).post("/api/me/feedback").set(auth(o.token)).send(body);
    expect((await f({ kind: "problem", message: "ق" })).status).toBe(400); // قصيرة
    expect((await f({ kind: "problem", message: "الصفحة بتفتح بطيئة جدًا" })).status).toBe(201);
    expect((await O(t, "get", "/overview")).body.feedbackNew).toBe(1);
    const list = (await O(t, "get", "/feedback")).body.items;
    expect([list.length, list[0].kind, list[0].org]).toEqual([1, "problem", "Org A"]);
    await O(t, "put", `/feedback/${list[0].id}`, { status: "done" });
    expect((await O(t, "get", "/feedback")).body.items).toHaveLength(0);
    expect((await O(t, "get", "/feedback?status=done")).body.items).toHaveLength(1);
    for (let i = 0; i < 4; i++) await f({ kind: "suggestion", message: "اقتراح رقم " + i });
    expect((await f({ kind: "suggestion", message: "اقتراح زيادة عن الحد" })).body.error.code).toBe("feedback_rate_limited");
  });

  it("المسؤولون: قايمة وبحث، إعادة تعيين كلمة المرور (مؤقتة تتغيّر)، إلغاء 2FA، وإيقاف بيقفل الجلسات", async () => {
    const t = await ownerToken(); const o = await makeOrg("B", "b@b.test");
    const list = (await O(t, "get", "/admins?q=Org B")).body.items;
    expect(list.map((a: any) => a.email)).toEqual(["b@b.test"]);
    const id = list[0].id;
    const rp = await O(t, "post", `/admins/${id}/reset-password`);
    expect(rp.body.temporaryPassword.length).toBeGreaterThanOrEqual(12);
    const lg = await request(app).post("/api/auth/login").send({ orgId: o.code, email: "b@b.test", password: rp.body.temporaryPassword });
    expect([lg.status, lg.body.mustChangePassword]).toEqual([200, true]);
    await prisma.user.update({ where: { id }, data: { totpEnabled: true, totpSecret: "SECRET" } });
    await O(t, "post", `/admins/${id}/disable-2fa`);
    expect((await prisma.user.findUniqueOrThrow({ where: { id }, select: { totpEnabled: true } })).totpEnabled).toBe(false);
    await O(t, "post", `/admins/${id}/status`, { status: "suspended" });
    expect((await request(app).post("/api/auth/login").send({ orgId: o.code, email: "b@b.test", password: rp.body.temporaryPassword })).status).toBe(401);
    // مستخدم عادي مش مسؤول: 404
    const stu = await prisma.user.create({ data: { orgId: o.orgId, email: "x@b.test", name: "عادي", passwordHash: "x", kind: "teacher" } });
    expect((await O(t, "post", `/admins/${stu.id}/reset-password`)).status).toBe(404);
    expect((await prisma.auditLog.findMany({ where: { action: "admin.password_reset" } })).length).toBe(1);
  });

  it("رسالة المالك لمسؤولي المؤسسات المختارة بس، وبتتسجّل، وسجل التراخيص والأمان", async () => {
    const t = await ownerToken(); const a = await makeOrg("C", "c@c.test"), b = await makeOrg("D", "d@d.test");
    const m = await O(t, "post", "/messages", { subject: "صيانة", body: "هتحصل صيانة الليلة", orgIds: [a.orgId] });
    expect([m.status, m.body.orgs, m.body.recipients]).toEqual([201, 1, 1]);
    const na = await prisma.notification.findMany({ where: { orgId: a.orgId, type: "owner.message" } });
    expect(na).toHaveLength(1);
    expect(await prisma.notification.count({ where: { orgId: b.orgId, type: "owner.message" } })).toBe(0);
    expect((await O(t, "post", "/messages", { subject: "عام", body: "رسالة للكل هنا" })).body.orgs).toBe(2);
    expect((await O(t, "get", "/messages")).body.items).toHaveLength(2);
    await O(t, "put", `/orgs/${a.orgId}/license`, { features: ["lms.core"] });
    const lic = (await O(t, "get", "/audit?kind=license")).body.items;
    expect(lic.some((x: any) => x.action === "license.updated")).toBe(true);
    expect(lic.some((x: any) => x.action === "owner.message_sent")).toBe(false);
    expect((await O(t, "get", "/audit?kind=security")).body.items.some((x: any) => x.action === "owner.message_sent")).toBe(true);
  });

  it("إنشاء جهة بفروعها في خطوة، والخروج من كل الأجهزة بيلغي الجلسات القديمة", async () => {
    const t = await ownerToken();
    const r = await O(t, "post", "/orgs", { name: "جامعة الاختبار", institutionType: "university", adminEmail: "u@u.test", adminName: "مدير", extraSchools: ["كلية الهندسة", "كلية الطب"] });
    expect(r.status).toBe(201);
    expect((await prisma.school.findMany({ where: { orgId: r.body.orgId } })).map((s) => s.name).sort()).toEqual(["جامعة الاختبار", "كلية الطب", "كلية الهندسة"].sort());
    expect((await O(t, "get", "/me")).status).toBe(200);
    await new Promise((r2) => setTimeout(r2, 1100)); // iat بالثواني: التوكن القديم لازم يكون من ثانية قبل الخروج
    expect((await O(t, "post", "/logout-all")).status).toBe(200);
    expect((await O(t, "get", "/me")).status).toBe(401);
    const t2 = await ownerToken(); // دخول جديد بعد الخروج الجماعي بيشتغل
    expect((await O(t2, "get", "/me")).status).toBe(200);
  });
});
