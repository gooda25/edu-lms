import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth, makeOrg, ownerToken } from "./helpers";
import { csv, importFile, schoolFixture, STUDENT_HEADER } from "./people-helpers";

describe("إعدادات المؤسسة وقوالب الصفوف", () => {
  it("المنهج ومسؤول البيانات والتقويم، وبيانات غلط مرفوضة، ومدير الفرع ممنوع", async () => {
    const o = await makeOrg("A", "a@a.test");
    const ok = await request(app).put("/api/admin/org").set(auth(o.token)).send({ curriculum: "igcse", calendar: "hijri", weekendDays: [5, 6], timezone: "Asia/Riyadh", dpoName: "مسؤول البيانات", dpoEmail: "dpo@a.test" });
    expect(ok.status).toBe(200);
    expect((await request(app).get("/api/admin/org").set(auth(o.token))).body).toMatchObject({ curriculum: "igcse", calendar: "hijri", dpoEmail: "dpo@a.test", timezone: "Asia/Riyadh" });
    for (const bad of [{ curriculum: "xx" }, { timezone: "Mars/Base" }, { dpoEmail: "nope" }, { weekendDays: [9] }])
      expect((await request(app).put("/api/admin/org").set(auth(o.token)).send(bad)).status).toBe(400);
    const sa = await request(app).post("/api/admin/users").set(auth(o.token)).send({ email: "m@a.test", name: "مدير فرع", roleKey: "school_admin", schoolId: o.schoolId });
    const f = await request(app).post("/api/auth/login").send({ orgId: o.code, email: "m@a.test", password: sa.body.initialPassword });
    const tk = (await request(app).post("/api/auth/change-password").set(auth(f.body.accessToken)).send({ current: sa.body.initialPassword, next: "Strong-pass-12345" })).body.accessToken;
    expect((await request(app).put("/api/admin/org").set(auth(tk)).send({ curriculum: "ib" })).status).toBe(403);
  });

  it("القوالب من إعدادات المنصة (مش من الكود): بتنشئ المراحل والصفوف ومبتكررش", async () => {
    const o = await makeOrg("A", "a@a.test");
    expect((await request(app).post("/api/admin/academic/units/from-preset").set(auth(o.token)).send({ preset: "EG" })).status).toBe(404);
    const ot = await ownerToken();
    await request(app).put("/api/owner/panel/settings/academic.presets").set(auth(ot)).send({ value: { EG: [{ stage: "ابتدائي", grades: ["الصف الأول", "الصف الثاني"] }, { stage: "إعدادي", grades: ["الصف الأول الإعدادي"] }] } });
    const r = await request(app).post("/api/admin/academic/units/from-preset").set(auth(o.token)).send({ preset: "EG" });
    expect(r.body.created).toBe(5);
    expect((await request(app).post("/api/admin/academic/units/from-preset").set(auth(o.token)).send({ preset: "EG" })).body.created).toBe(0);
    expect((await prisma.unit.findMany({ where: { orgId: o.orgId, kind: "grade" } })).every((u) => u.parentId)).toBe(true);
  });

  it("اسم صف مكرر في مرحلتين: الاستيراد بالاسم بيترفض بدل التخمين", async () => {
    const o = await schoolFixture();
    const mk = async (name: string, parentId?: string) => (await request(app).post("/api/admin/academic/units").set(auth(o.token)).send({ schoolId: o.schoolId, kind: parentId ? "grade" : "stage", name, parentId })).body.id;
    const s1 = await mk("ابتدائي"), s2 = await mk("إعدادي");
    await mk("الصف الأول", s1); await mk("الصف الأول", s2);
    const r = await importFile(o.token, "students", csv([STUDENT_HEADER, STUDENT_HEADER.map((h) => ({ studentNo: "1", name: "منى أحمد", unit: "الصف الأول", guardian1Name: "ولي أمر", guardian1Email: "p@x.test" } as Record<string, string>)[h] ?? "")]), "mode=preview");
    expect(r.body.errors[0]).toMatchObject({ row: 2, field: "unit" });
  });
});

describe("الوضع التجريبي", () => {
  it("بيانات تجريبية للمؤسسات isDemo بس، وبتتمسح من غير لمس الحقيقي", async () => {
    const ot = await ownerToken();
    const demo = await request(app).post("/api/owner/panel/orgs").set(auth(ot)).send({ name: "مدرسة تجريبية", adminEmail: "d@d.test", adminName: "مدير تجريبي", isDemo: true });
    const real = await makeOrg("R", "r@r.test");
    // مؤسسة حقيقية: مرفوض
    expect((await request(app).post(`/api/owner/panel/orgs/${real.orgId}/demo-data`).set(auth(ot))).status).toBe(400);
    expect((await request(app).delete(`/api/owner/panel/orgs/${real.orgId}/demo-data`).set(auth(ot))).status).toBe(400);
    const seed = await request(app).post(`/api/owner/panel/orgs/${demo.body.orgId}/demo-data`).set(auth(ot));
    expect(seed.status, JSON.stringify(seed.body)).toBe(201);
    expect(seed.body).toMatchObject({ teachers: 2, students: 20 });
    expect(await prisma.guardianLink.count({ where: { student: { orgId: demo.body.orgId } } })).toBe(20);
    expect(await prisma.enrollment.count({ where: { orgId: demo.body.orgId } })).toBe(20);
    // حقيقي ما اتلمسش
    expect(await prisma.user.count({ where: { orgId: real.orgId } })).toBe(1);
    const purge = await request(app).delete(`/api/owner/panel/orgs/${demo.body.orgId}/demo-data`).set(auth(ot));
    expect(purge.status).toBe(200);
    expect(await prisma.studentProfile.count({ where: { orgId: demo.body.orgId } })).toBe(0);
    expect(await prisma.section.count({ where: { orgId: demo.body.orgId } })).toBe(0);
    // أدمن المؤسسة التجريبية لسه موجود
    expect(await prisma.user.count({ where: { orgId: demo.body.orgId, kind: "staff" } })).toBe(1);
  });
});
