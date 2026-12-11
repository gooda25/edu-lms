import crypto from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth, makeOrg, OWNER, ownerToken } from "./helpers";

async function newToken(scopes: string[], extra: object = {}) {
  const ot = await ownerToken();
  const r = await request(app).post("/api/owner/panel/service-tokens").set(auth(ot)).send({ name: "console", scopes, ...extra });
  expect(r.status).toBe(201);
  return r.body as { id: string; token: string; signingKey: string };
}

function signedPost(path: string, tk: { token: string; signingKey: string }, body: object, key: string = crypto.randomUUID(), tsOffset = 0, signPath?: string) {
  const raw = JSON.stringify(body);
  const ts = Math.floor(Date.now() / 1000) + tsOffset;
  const sig = "sha256=" + crypto.createHmac("sha256", tk.signingKey).update(`${ts}.POST.${signPath ?? path}.${raw}`).digest("hex");
  return request(app).post(path).set(auth(tk.token)).set("x-edu-timestamp", String(ts)).set("idempotency-key", key)
    .set("x-edu-signature", sig).set("content-type", "application/json").send(raw);
}

describe("Owner API v1", () => {
  it("المالك لازم يفعّل 2FA قبل أي صلاحية، وتوكن الإعداد ميفتحش اللوحة", async () => {
    await ownerToken(); // ينشئ الحساب ويفعّل 2FA
    await prisma.platformAdmin.updateMany({ data: { totpEnabled: false } });
    const r = await request(app).post("/api/owner/panel/login").send(OWNER);
    expect(r.body.setupRequired).toBe(true);
    expect(r.body.accessToken).toBeUndefined();
    expect((await request(app).get("/api/owner/panel/orgs").set(auth(r.body.setupToken))).status).toBe(403);
  });

  it("قراءة: tenants وusage وhealth بأرقام مجمّعة من غير بيانات أشخاص", async () => {
    const a = await makeOrg("A", "a@a.test");
    const tk = await newToken(["read"]);
    const t = await request(app).get("/api/owner/v1/tenants").set(auth(tk.token));
    expect(t.status).toBe(200);
    expect(t.body.total).toBe(1);
    expect(t.body.items[0]).toMatchObject({ id: a.orgId, type: "school", users: 1 });
    expect((await request(app).get(`/api/owner/v1/tenants/${a.orgId}`).set(auth(tk.token))).body).toMatchObject({ id: a.orgId, code: a.code, country: "EG", currency: "EGP", locale: "ar", dataRegion: "eg", privacyRegime: "eg_law151", timezone: "Africa/Cairo" });
    expect((await request(app).get("/api/owner/v1/tenants/nope").set(auth(tk.token))).body.error.code).toBe("tenant_not_found");
    expect((await request(app).get("/api/owner/v1/tenants?take=1&skip=1").set(auth(tk.token))).body.items).toEqual([]);
    expect(JSON.stringify(t.body)).not.toMatch(/a@a\.test|email|passwordHash/);
    const u = await request(app).get(`/api/owner/v1/tenants/${a.orgId}/usage`).set(auth(tk.token));
    expect(u.body).toMatchObject({ users: 1, schools: 1, files: 0, storageBytes: 0 });
    expect((await request(app).get("/api/owner/v1/health").set(auth(tk.token))).body.product).toBe("lms");
  });

  it("بدون توكن خدمة أو بتوكن مستخدم/مالك مرفوض", async () => {
    const a = await makeOrg("A", "a@a.test");
    expect((await request(app).get("/api/owner/v1/tenants")).status).toBe(401);
    expect((await request(app).get("/api/owner/v1/tenants").set(auth(a.token))).status).toBe(401);
    expect((await request(app).get("/api/owner/v1/tenants").set(auth(await ownerToken()))).status).toBe(401);
  });

  it("إيقاف موقّع: توقيع غلط، timestamp قديم، وscope ناقص كلهم مرفوضين", async () => {
    const a = await makeOrg("A", "a@a.test");
    const tk = await newToken(["suspend"]);
    const p = `/api/owner/v1/tenants/${a.orgId}/suspend`;
    const bad = await request(app).post(p).set(auth(tk.token)).set("x-edu-timestamp", String(Math.floor(Date.now() / 1000))).set("idempotency-key", "k1-idem-key").set("x-edu-signature", "sha256=00").send({ reason: "تأخر السداد" });
    expect(bad.status).toBe(401);
    expect((await signedPost(p, tk, { reason: "تأخر السداد" }, "k2-idem-key", -600)).status).toBe(400);
    const ro = await newToken(["read"]);
    expect((await signedPost(p, ro, { reason: "تأخر السداد" })).status).toBe(403);
    expect((await prisma.organization.findUnique({ where: { id: a.orgId } }))?.status).toBe("active");
    // توقيع صالح لمسار تاني (suspend) مينفعش يتستخدم على resume
    expect((await signedPost(`/api/owner/v1/tenants/${a.orgId}/resume`, tk, { reason: "تأخر السداد" }, "k4-idem-key", 0, p)).status).toBe(401);
    // السبب أقصر من 5 حروف مرفوض
    expect((await signedPost(p, tk, { reason: "abcd" }, "k5-idem-key")).status).toBe(400);
    // جسم متعدّل بعد التوقيع
    const raw = JSON.stringify({ reason: "سبب أصلي" });
    const ts = Math.floor(Date.now() / 1000);
    const sig = "sha256=" + crypto.createHmac("sha256", tk.signingKey).update(`${ts}.POST.${p}.${raw}`).digest("hex");
    const tampered = await request(app).post(p).set(auth(tk.token)).set("x-edu-timestamp", String(ts)).set("idempotency-key", "k3-idem-key").set("x-edu-signature", sig).set("content-type", "application/json").send(JSON.stringify({ reason: "سبب مختلف" }));
    expect(tampered.status).toBe(401);
  });

  it("إيقاف ناجح يوقف دخول المؤسسة، ومعاه سبب وسجل تدقيق، وإعادة الإرسال بنفس المفتاح idempotent", async () => {
    const a = await makeOrg("A", "a@a.test");
    const tk = await newToken(["suspend"]);
    const p = `/api/owner/v1/tenants/${a.orgId}/suspend`;
    const ok = await signedPost(p, tk, { reason: "تأخر السداد" }, "same-key");
    expect(ok.status).toBe(200);
    expect((await request(app).get("/api/auth/me").set(auth(a.token))).status).toBe(401);
    // رجّع نشاط يدويًا ثم أعد نفس الأمر: لازم نفس الرد من غير تنفيذ تاني
    await prisma.organization.update({ where: { id: a.orgId }, data: { status: "active" } });
    const again = await signedPost(p, tk, { reason: "تأخر السداد" }, "same-key");
    expect(again.body).toEqual({ ok: true, replay: true, result: ok.body.result });
    expect(ok.body).toMatchObject({ ok: true, replay: false, result: { status: "suspended" } });
    expect((await prisma.organization.findUnique({ where: { id: a.orgId } }))?.status).toBe("active");
    // نفس المفتاح على مؤسسة تانية = 409
    const b = await makeOrg("B", "b@b.test");
    expect((await signedPost(`/api/owner/v1/tenants/${b.orgId}/suspend`, tk, { reason: "تأخر السداد" }, "same-key")).status).toBe(409);
    const log = await prisma.auditLog.findFirst({ where: { action: "owner_api.suspended", orgId: a.orgId } });
    expect(log?.meta).toMatchObject({ reason: "تأخر السداد" });
    // مفتاح قصير (أقل من 8 حروف) مرفوض
    expect((await signedPost(p, tk, { reason: "تأخر السداد" }, "short")).status).toBe(400);
    // السبب إجباري
    expect((await signedPost(p, tk, {}, "k9-idem-key")).status).toBe(400);
  });

  it("ترخيص موقّع بيغيّر الرخصة، والتوكن الملغي والـIP غير المسموح مرفوضين", async () => {
    const a = await makeOrg("A", "a@a.test");
    const tk = await newToken(["license"]);
    const r = await signedPost(`/api/owner/v1/tenants/${a.orgId}/license`, tk, { reason: "تجديد سنوي", plan: "pro", features: ["lms.core"], maxStudents: 500, storageMb: 100, expiresAt: null });
    expect(r.status).toBe(200);
    expect((await request(app).get("/api/admin/features/ping").set(auth(a.token))).status).toBe(200);
    const ot = await ownerToken();
    await request(app).post(`/api/owner/panel/service-tokens/${tk.id}/revoke`).set(auth(ot));
    expect((await request(app).get("/api/owner/v1/tenants").set(auth(tk.token))).status).toBe(401);
    const ipRestricted = await newToken(["read"], { allowedIps: ["203.0.113.9"] });
    expect((await request(app).get("/api/owner/v1/tenants").set(auth(ipRestricted.token))).status).toBe(403);
  });
});
