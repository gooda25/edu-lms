import request from "supertest";
import { describe, expect, it } from "vitest";
import { app, auth, makeOrg, ownerToken } from "./helpers";

const PDF = Buffer.from("%PDF-1.4\n" + "x".repeat(2000));

describe("الترخيص والملفات", () => {
  it("ميزة خارج الرخصة = 402، وبعد إضافتها تشتغل، وانتهاء الرخصة يوقفها", async () => {
    const a = await makeOrg("A", "a@a.test");
    const ot = await ownerToken();
    expect((await request(app).get("/api/admin/features/ping").set(auth(a.token))).status).toBe(402);
    const put = (body: object) => request(app).put(`/api/owner/panel/orgs/${a.orgId}/license`).set(auth(ot)).send(body);
    await put({ plan: "basic", features: ["lms.core"], maxStudents: null, storageMb: null, expiresAt: null });
    expect((await request(app).get("/api/admin/features/ping").set(auth(a.token))).status).toBe(200);
    await put({ plan: "basic", features: ["lms.core"], maxStudents: null, storageMb: null, expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect((await request(app).get("/api/admin/features/ping").set(auth(a.token))).status).toBe(402);
  });

  it("الرخصة التجريبية بتاخد قيمها من إعدادات المنصة", async () => {
    const ot = await ownerToken();
    await request(app).put("/api/owner/panel/settings/trial.defaults").set(auth(ot)).send({ value: { features: ["lms.core"], storageMb: 7, days: 14 } });
    const a = await makeOrg("A", "a@a.test");
    const orgs = await request(app).get("/api/owner/panel/orgs").set(auth(ot));
    const lic = orgs.body.items.find((o: any) => o.id === a.orgId).license;
    expect(lic.storageMb).toBe(7);
    expect(lic.features).toEqual(["lms.core"]);
  });

  it("الرفع: فحص المحتوى مش الـmimetype، والحصة", async () => {
    const a = await makeOrg("A", "a@a.test");
    const up = (buf: Buffer, ct = "application/pdf") => request(app).post("/api/admin/files").set(auth(a.token)).set("x-branch-id", a.schoolId).set("content-type", ct).send(buf);
    const ok = await up(PDF);
    expect(ok.status).toBe(201);
    expect(ok.body.path.startsWith(`${a.orgId}/${a.schoolId}/`)).toBe(true);
    // exe متنكر في صورة PDF بالـheader
    expect((await up(Buffer.from("MZ\x90\x00 fake exe"), "application/pdf")).status).toBe(415);
    // سقف التخزين
    const ot = await ownerToken();
    await request(app).put(`/api/owner/panel/orgs/${a.orgId}/license`).set(auth(ot)).send({ plan: "t", features: ["lms.core"], maxStudents: null, storageMb: 1, expiresAt: null });
    const big = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(1024 * 1024 + 10)]);
    expect((await up(big)).status).toBe(413);
  });
});
