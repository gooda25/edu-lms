import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { defaultCurrency, defaultDataRegion, privacyRegime } from "../src/core/region";
import { app, auth, makeOrg, ownerToken } from "./helpers";

const create = (t: string, body: object) => request(app).post("/api/owner/panel/orgs").set(auth(t)).send({ name: "مؤسسة", adminEmail: `a${Math.random().toString(36).slice(2)}@x.test`, adminName: "مدير", ...body });

describe("ملف المؤسسة الموحد (عملة، لغة، منطقة بيانات، خصوصية)", () => {
  it("الافتراضي من البلد، والخصوصية بتتحسب", () => {
    expect([defaultCurrency("EG"), defaultCurrency("SA"), defaultCurrency("AE"), defaultCurrency("KW"), defaultCurrency("DE"), defaultCurrency("US")]).toEqual(["EGP", "SAR", "AED", "KWD", "EUR", "USD"]);
    expect([defaultDataRegion("EG"), defaultDataRegion("SA"), defaultDataRegion("FR"), defaultDataRegion("US")]).toEqual(["eg", "sa", "eu", "eg"]);
    expect([privacyRegime("EG"), privacyRegime("QA"), privacyRegime("IE"), privacyRegime("US")]).toEqual(["eg_law151", "gulf_pdpl", "gdpr", "other"]);
  });

  it("إنشاء مؤسسة خليجية وأوروبية، وOwner API بيرجّع الملف، والأدمن يعدّل اللغة والاسم الإنجليزي بس", async () => {
    const ot = await ownerToken();
    const sa = await create(ot, { country: "sa", nameEn: "Riyadh School", timezone: "Asia/Riyadh" });
    expect(sa.status).toBe(201);
    const org = await prisma.organization.findFirstOrThrow({ where: { name: "مؤسسة" } });
    expect(org).toMatchObject({ country: "SA", currency: "SAR", locale: "ar", dataRegion: "sa", nameEn: "Riyadh School" });
    const eu = await create(ot, { country: "DE", currency: "chf", dataRegion: "eu", locale: "en", name: "Berlin" });
    expect(eu.status).toBe(201);
    expect(await prisma.organization.findFirstOrThrow({ where: { name: "Berlin" } })).toMatchObject({ currency: "CHF", dataRegion: "eu", locale: "en" });
    expect((await create(ot, { country: "EG", currency: "EGPX" })).status).toBe(400);
    expect((await create(ot, { dataRegion: "mars" })).status).toBe(400);
    // الأدمن يشوف الملف وخصوصيته
    const a = await makeOrg("B", "b@b.test");
    const mine = await request(app).get("/api/admin/org").set(auth(a.token));
    expect(mine.body).toMatchObject({ country: "EG", currency: "EGP", locale: "ar", dataRegion: "eg", privacyRegime: "eg_law151" });
    expect((await request(app).put("/api/admin/org").set(auth(a.token)).send({ locale: "en", nameEn: "Nile School" })).status).toBe(200);
    // العميل مبيغيّرش البلد ولا العملة ولا مكان البيانات (الحقول ببساطة مش في مخطط التعديل)
    await request(app).put("/api/admin/org").set(auth(a.token)).send({ country: "SA", currency: "SAR", dataRegion: "sa" });
    expect(await prisma.organization.findFirstOrThrow({ where: { code: a.code } })).toMatchObject({ country: "EG", currency: "EGP", dataRegion: "eg", locale: "en", nameEn: "Nile School" });
  });

  it("المالك يغيّر البلد والعملة ومكان البيانات بسبب مكتوب وبيتسجّل، وحساب العميل ممنوع", async () => {
    const ot = await ownerToken();
    const a = await makeOrg("C", "c@c.test");
    expect((await request(app).put(`/api/owner/panel/orgs/${a.orgId}/profile`).set(auth(ot)).send({ country: "AE", currency: "AED" })).status).toBe(400); // السبب إجباري
    const r = await request(app).put(`/api/owner/panel/orgs/${a.orgId}/profile`).set(auth(ot)).send({ country: "ae", currency: "aed", dataRegion: "ae", reason: "نقل العميل لفرع الإمارات" });
    expect(r.body).toMatchObject({ country: "AE", currency: "AED", dataRegion: "ae", privacyRegime: "gulf_pdpl" });
    expect(await prisma.auditLog.findFirstOrThrow({ where: { action: "organization.profile_changed", orgId: a.orgId } })).toMatchObject({ actorType: "owner" });
    expect((await request(app).put(`/api/owner/panel/orgs/nope/profile`).set(auth(ot)).send({ reason: "تجربة", country: "SA" })).status).toBe(404);
    // مسجّل دخول كأدمن مؤسسة: ممنوع
    expect((await request(app).put(`/api/owner/panel/orgs/${a.orgId}/profile`).set(auth(a.token)).send({ country: "SA", reason: "محاولة العميل" })).status).toBe(403);
  });
});
