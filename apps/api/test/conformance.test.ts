import crypto from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { integrationWebhookKey, signingKeyFor, signRequest, verifyRequest } from "../src/core/security";
import { app, auth, makeOrg, ownerToken } from "./helpers";

// اتفاقات NAMING.md المشتركة بين المنتجات التلاتة
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("NAMING.md: التوقيع", () => {
  it("متجه اختبار ثابت: HMAC-SHA256 على {ts}.{METHOD}.{path}.{rawBody}", () => {
    const sig = signRequest("k", { timestamp: "1765360000", method: "post", path: "/api/owner/v1/tenants/t1/suspend", rawBody: '{"reason":"abcde"}' });
    const expected = "sha256=" + crypto.createHmac("sha256", "k").update('1765360000.POST./api/owner/v1/tenants/t1/suspend.{"reason":"abcde"}').digest("hex");
    expect(sig).toBe(expected);
    expect(verifyRequest("k", { timestamp: "1765360000", method: "POST", path: "/api/owner/v1/tenants/t1/suspend", rawBody: '{"reason":"abcde"}', signature: sig, nowSec: 1765360100 })).toBe(true);
  });
  it("وقت بالمللي ثانية أو قديم أو method/path/جسم مختلف = مرفوض", () => {
    const p = { timestamp: "1765360000", method: "POST", path: "/a", rawBody: "{}" };
    const signature = signRequest("k", p);
    expect(verifyRequest("k", { ...p, signature, nowSec: 1765360000 })).toBe(true);
    expect(verifyRequest("k", { ...p, signature, nowSec: 1765360000 + 301 })).toBe(false);
    const ms = { ...p, timestamp: "1765360000000" };
    expect(verifyRequest("k", { ...ms, signature: signRequest("k", ms), nowSec: 1765360000 })).toBe(false);
    for (const bad of [{ method: "PUT" }, { path: "/b" }, { rawBody: "{ }" }]) expect(verifyRequest("k", { ...p, ...bad, signature, nowSec: 1765360000 })).toBe(false);
  });
  it("مفاتيح مختلفة لكل label ولكل id", () => {
    expect(integrationWebhookKey("x")).not.toBe(signingKeyFor("x"));
    expect(integrationWebhookKey("x")).not.toBe(integrationWebhookKey("y"));
  });
  it("Owner API بيرفض الوقت بالمللي ثانية", async () => {
    const ot = await ownerToken();
    const a = await makeOrg("A", "a@a.test");
    const tk = (await request(app).post("/api/owner/panel/service-tokens").set(auth(ot)).send({ name: "console", scopes: ["suspend"] })).body;
    const path = `/api/owner/v1/tenants/${a.orgId}/suspend`, raw = JSON.stringify({ reason: "تأخر السداد" });
    const ts = String(Date.now());
    const r = await request(app).post(path).set(auth(tk.token)).set("x-edu-timestamp", ts).set("idempotency-key", "idem-key-1").set("x-edu-signature", signRequest(tk.signingKey, { timestamp: ts, method: "POST", path, rawBody: raw })).set("content-type", "application/json").send(raw);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("invalid_signed_headers");
  });
});

describe("NAMING.md: الأخطاء والقوائم والمعرّفات", () => {
  it("شكل الخطأ { error: { code, ar, en } } وأكواد HTTP الصح", async () => {
    const o = await makeOrg("A", "a@a.test");
    const cases: [request.Response, number, string][] = [
      [await request(app).get("/api/admin/users"), 401, "unauthorized"],
      [await request(app).get("/api/owner/panel/orgs").set(auth(o.token)), 403, "forbidden"],
      [await request(app).get("/api/admin/features/ping").set(auth(o.token)), 402, "license_feature_unavailable"],
      [await request(app).get("/api/admin/people/students/nope").set(auth(o.token)), 404, "not_found"],
      [await request(app).post("/api/admin/schools").set(auth(o.token)).send({}), 400, "validation_error"],
    ];
    for (const [r, status, code] of cases) {
      expect(r.status).toBe(status);
      expect(r.body.error).toEqual({ code, ar: expect.any(String), en: expect.any(String) });
    }
    // سقف المحاولات
    for (let i = 0; i < 5; i++) await request(app).post("/api/auth/login").send({ orgId: o.code, email: "a@a.test", password: "bad" });
    const locked = await request(app).post("/api/auth/login").send({ orgId: o.code, email: "a@a.test", password: o.password });
    expect([locked.status, locked.body.error.code]).toEqual([429, "account_locked"]);
  });

  it("القوائم { total, items } بـtake/skip", async () => {
    const o = await makeOrg("A", "a@a.test");
    for (const path of ["/api/admin/users", "/api/admin/schools", "/api/admin/audit", "/api/admin/people/students", "/api/admin/academic/years", "/api/admin/academic/units", "/api/admin/academic/courses", "/api/admin/academic/sections"]) {
      const r = await request(app).get(path).set(auth(o.token));
      expect(r.status, path).toBe(200);
      expect(r.body, path).toEqual({ total: expect.any(Number), items: expect.any(Array) });
    }
    // بريد مكرر = 409 واضح مش 500
    const dup = await request(app).post("/api/admin/users").set(auth(o.token)).send({ email: "a@a.test", name: "مكرر", roleKey: "school_admin", schoolId: o.schoolId });
    expect([dup.status, dup.body.error.code]).toEqual([409, "already_exists"]);
    for (const e of ["x1", "x2", "x3"]) await request(app).post("/api/admin/users").set(auth(o.token)).send({ email: `${e}@a.test`, name: `User ${e}`, roleKey: "school_admin", schoolId: o.schoolId });
    const page = await request(app).get("/api/admin/users?take=2&skip=1").set(auth(o.token));
    expect(page.body.total).toBe(4);
    expect(page.body.items).toHaveLength(2);
  });

  it("المعرّفات UUID v4 والجداول snake_case بالجمع", async () => {
    const o = await makeOrg("A", "a@a.test");
    for (const id of [o.orgId, o.schoolId]) expect(id).toMatch(UUID);
    const me = await request(app).get("/api/auth/me").set(auth(o.token));
    expect(me.body.id).toMatch(UUID);
    const tables = (await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT LIKE '\\_%'`).map((t) => t.tablename);
    for (const t of tables) expect(t, t).toMatch(/^[a-z]+(_[a-z]+)*$/);
    expect(tables).toEqual(expect.arrayContaining(["organizations", "users", "student_profiles", "product_links", "audit_logs"]));
  });

  it("الصلاحيات <المورد>.<الإجراء> وأحداث التدقيق بصيغة الماضي", async () => {
    const o = await makeOrg("A", "a@a.test");
    const me = await request(app).get("/api/auth/me").set(auth(o.token));
    for (const p of me.body.permissions) expect(p, p).toMatch(/^[a-z_]+\.[a-z_]+$/);
    expect(me.body.permissions).toEqual(expect.arrayContaining(["student.view", "student.import", "academic.view", "user.view"]));
    expect(me.body.permissions.some((p: string) => p.endsWith(".read") || p === "import.run")).toBe(false);
    await request(app).post("/api/admin/schools").set(auth(o.token)).send({ name: "فرع جديد" });
    const actions = (await prisma.auditLog.findMany({ where: { orgId: o.orgId } })).map((l) => l.action);
    for (const a of actions) expect(a, a).toMatch(/^[a-z_0-9]+\.[a-z_0-9]+$/);
    expect(actions).toEqual(expect.arrayContaining(["school.created", "organization.created"]));
  });
});

describe("NAMING.md: product_links", () => {
  it("تسجيل ربط من لوحة المالك: عنوان http/https بس، وتكرار وفرع من مؤسسة تانية مرفوضين", async () => {
    const ot = await ownerToken();
    const a = await makeOrg("A", "a@a.test");
    const b = await makeOrg("B", "b@b.test");
    const body = { organizationId: a.orgId, product: "sms", externalOrganizationId: "11111111-1111-4111-8111-111111111111", webhookUrl: "https://sms.example.test/api/integration/v1/webhooks" };
    expect((await request(app).post("/api/owner/panel/product-links").set(auth(ot)).send({ ...body, webhookUrl: "javascript:alert(1)" })).status).toBe(400);
    expect((await request(app).post("/api/owner/panel/product-links").set(auth(ot)).send({ ...body, webhookUrl: "ftp://x.test/a" })).status).toBe(400);
    expect((await request(app).post("/api/owner/panel/product-links").set(auth(ot)).send({ ...body, product: "lms" })).status).toBe(400);
    expect((await request(app).post("/api/owner/panel/product-links").set(auth(ot)).send({ ...body, schoolId: b.schoolId })).body.error.code).toBe("school_not_in_organization");
    const ok = await request(app).post("/api/owner/panel/product-links").set(auth(ot)).send(body);
    expect(ok.status).toBe(201);
    expect(ok.body.id).toMatch(UUID);
    expect((await request(app).post("/api/owner/panel/product-links").set(auth(ot)).send(body)).body.error.code).toBe("link_exists");
    expect((await request(app).post(`/api/owner/panel/product-links/${ok.body.id}/pause`).set(auth(ot))).body).toEqual({ ok: true });
    expect((await prisma.productLink.findUnique({ where: { id: ok.body.id } }))?.status).toBe("paused");
    // مستخدم المؤسسة مبيعملش ربط بنفسه
    expect((await request(app).post("/api/owner/panel/product-links").set(auth(a.token)).send(body)).status).toBe(403);
    expect((await request(app).get("/api/owner/panel/product-links").set(auth(ot))).body).toMatchObject({ total: 1 });
  });
});

describe("NAMING.md: التواريخ", () => {
  it("تاريخ من غير وقت بصيغة YYYY-MM-DD (السنة، الترم، تاريخ ميلاد الطالب)", async () => {
    const { schoolFixture, importFile, csv, STUDENT_HEADER } = await import("./people-helpers");
    const o = await schoolFixture();
    const years = await request(app).get("/api/admin/academic/years").set(auth(o.token));
    expect(years.body.items[0]).toMatchObject({ startsOn: "2026-09-01", endsOn: "2027-06-30" });
    expect(years.body.items[0].terms[0]).toMatchObject({ startsOn: "2026-09-15", endsOn: "2027-01-20" });
    const m: Record<string, string> = { studentNo: "1", name: "منى أحمد", unit: "G4", birthDate: "2015-05-03", guardian1Name: "ولي أمر", guardian1Email: "p@x.test" };
    await importFile(o.token, "students", csv([STUDENT_HEADER, STUDENT_HEADER.map((h) => m[h] ?? "")]), "mode=commit&createMissingUnits=1");
    const list = await request(app).get("/api/admin/people/students").set(auth(o.token));
    const d = await request(app).get(`/api/admin/people/students/${list.body.items[0].id}`).set(auth(o.token));
    expect(d.body.birthDate).toBe("2015-05-03");
    // الأوقات الكاملة ISO بـZ
    const audit = await request(app).get("/api/admin/audit").set(auth(o.token));
    expect(audit.body.items[0].at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
});
