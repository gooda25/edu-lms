import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth, makeOrg, ownerToken } from "./helpers";

const lic = (t: string, id: string, body: object) => request(app).put(`/api/owner/panel/orgs/${id}/license`).set(auth(t)).send(body);

describe("لوحة المالك: التراخيص والباقات والبيزنس", () => {
  it("تعديل الترخيص من غير تجديد (التاريخ ثابت)، والتجديد بيمد، وأسماء الميزات بصيغة منتج.اسم", async () => {
    const t = await ownerToken(); const o = await makeOrg("A", "a@a.test");
    const exp = new Date(Date.now() + 10 * 864e5).toISOString();
    await lic(t, o.orgId, { plan: "custom", features: ["lms.core"], expiresAt: exp, maxStudents: 100 });
    const upd = await lic(t, o.orgId, { features: ["lms.core", "lms.magazine"], storageMb: 500 }); // من غير expiresAt
    expect(upd.body.features).toEqual(["lms.core", "lms.magazine"]);
    expect([new Date(upd.body.expiresAt).toISOString(), upd.body.maxStudents, upd.body.storageMb]).toEqual([exp, 100, 500]);
    expect((await lic(t, o.orgId, { features: ["MagazineFeature"] })).status).toBe(400);
    const ren = await request(app).post(`/api/owner/panel/orgs/${o.orgId}/license/renew`).set(auth(t)).send({ days: 30 });
    expect(new Date(ren.body.expiresAt).getTime()).toBe(new Date(exp).getTime() + 30 * 864e5); // مد من تاريخ الانتهاء
    await lic(t, o.orgId, { expiresAt: new Date(Date.now() - 5 * 864e5).toISOString() });
    const ren2 = await request(app).post(`/api/owner/panel/orgs/${o.orgId}/license/renew`).set(auth(t)).send({ days: 10 });
    expect(Math.abs(new Date(ren2.body.expiresAt).getTime() - (Date.now() + 10 * 864e5))).toBeLessThan(60_000); // المنتهي بيمد من النهارده
    expect((await request(app).post(`/api/owner/panel/orgs/nope/license/renew`).set(auth(t)).send({ days: 5 })).status).toBe(404);
  });

  it("الباقات فاضية افتراضيًا (مفيش سعر ولا رقم)، وتتعرّف وتتطبّق على مؤسسة من غير لمس التاريخ، والسعر السنوي اختياري", async () => {
    const t = await ownerToken(); const o = await makeOrg("B", "b@b.test");
    expect((await request(app).get("/api/owner/panel/plans").set(auth(t))).body.items).toEqual([]);
    const f = await request(app).get("/api/owner/panel/features").set(auth(t));
    expect(f.body.items.every((x: any) => /^[a-z0-9_]+\.[a-z0-9_]+$/.test(x.key))).toBe(true);
    expect((await request(app).put("/api/owner/panel/plans/Bad Key").set(auth(t)).send({ name: "x" })).status).toBe(400);
    const p = await request(app).put("/api/owner/panel/plans/standard").set(auth(t)).send({ name: "قياسية", features: ["lms.core", "lms.courses"], limits: { maxStudents: 300 } });
    expect([p.status, p.body.annualPrice]).toEqual([200, null]);
    const exp = new Date(Date.now() + 40 * 864e5).toISOString();
    await lic(t, o.orgId, { expiresAt: exp });
    const ap = await request(app).post(`/api/owner/panel/orgs/${o.orgId}/license/apply-plan`).set(auth(t)).send({ planKey: "standard" });
    expect([ap.body.plan, ap.body.features, ap.body.maxStudents, new Date(ap.body.expiresAt).toISOString()]).toEqual(["standard", ["lms.core", "lms.courses"], 300, exp]);
    expect((await request(app).post(`/api/owner/panel/orgs/${o.orgId}/license/apply-plan`).set(auth(t)).send({ planKey: "nope" })).status).toBe(404);
    await request(app).delete("/api/owner/panel/plans/standard").set(auth(t));
    expect((await request(app).get("/api/owner/panel/plans").set(auth(t))).body.items).toEqual([]);
  });

  it("البيزنس: منتهي وقريب الانتهاء وتجارب وقليل الاستخدام والدخل null لحد ما فيه سعر", async () => {
    const t = await ownerToken();
    const a = await makeOrg("C", "c@c.test"), b = await makeOrg("D", "d@d.test"), c = await makeOrg("E", "e@e.test");
    await lic(t, a.orgId, { plan: "custom", expiresAt: new Date(Date.now() - 864e5).toISOString() });
    await lic(t, b.orgId, { plan: "custom", expiresAt: new Date(Date.now() + 5 * 864e5).toISOString() });
    await lic(t, c.orgId, { plan: "trial", expiresAt: new Date(Date.now() + 200 * 864e5).toISOString() });
    let biz = (await request(app).get("/api/owner/panel/business").set(auth(t))).body;
    expect(biz.expired.map((x: any) => x.id)).toEqual([a.orgId]);
    expect(biz.expiring.map((x: any) => x.id)).toEqual([b.orgId]);
    expect(biz.trials.map((x: any) => x.id)).toEqual([c.orgId]);
    expect(biz.lowUsage.length).toBe(3); // كلهم مستخدم واحد (< 5)
    expect(biz.income).toBeNull();
    expect(biz.totals.orgs).toBe(3);
    expect(biz.signups[0].count).toBe(3);
    await lic(t, c.orgId, { annualPrice: 1000 }); await lic(t, b.orgId, { annualPrice: 500 });
    await prisma.organization.update({ where: { id: b.orgId }, data: { currency: "SAR" } });
    biz = (await request(app).get("/api/owner/panel/business").set(auth(t))).body;
    expect(biz.income.annualByCurrency).toEqual({ EGP: 1000, SAR: 500 });
    // تعريف «قليل الاستخدام» من إعدادات المنصة
    await prisma.platformSetting.upsert({ where: { key: "business.lowUsageUsers" }, create: { key: "business.lowUsageUsers", value: 1 }, update: { value: 1 } });
    // سجل التدقيق مابيتمسحش (append-only)، وكل مؤسسة جديدة ليها نشاط، فمع الحد 1 مفيش حد «قليل الاستخدام»
    biz = (await request(app).get("/api/owner/panel/business").set(auth(t))).body;
    expect(biz.lowUsage).toEqual([]);
  });
});
