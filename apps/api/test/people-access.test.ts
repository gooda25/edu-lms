import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth, STRONG } from "./helpers";
import { csv, importFile, schoolFixture, STUDENT_HEADER } from "./people-helpers";

async function activateLogin(code: string, email: string, password: string) {
  const first = await request(app).post("/api/auth/login").send({ orgId: code, email, password });
  const ch = await request(app).post("/api/auth/change-password").set(auth(first.body.accessToken)).send({ current: password, next: STRONG });
  return ch.body.accessToken as string;
}

// مدرسة: معلمين اتنين، 4 طلاب، أخوين (نفس ولي الأمر) وطالب بولي أمرين، وشعبتين (كل معلم في شعبة)
async function world() {
  const o = await schoolFixture();
  const tr = await importFile(o.token, "teachers", csv([["name", "email"], ["معلمة أولى", "t1@x.test"], ["معلم ثان", "t2@x.test"]]));
  const g = (no: string, name: string, unit: string, e1: string, e2 = "") => {
    const m: Record<string, string> = { studentNo: no, name, unit, guardian1Name: "ولي أمر " + no, guardian1Email: e1, guardian2Name: e2 ? "ولية أمر " + no : "", guardian2Email: e2, nationalId: no === "1" ? "30501011234567" : "" };
    return STUDENT_HEADER.map((h) => m[h] ?? "");
  };
  const sr = await importFile(o.token, "students", csv([STUDENT_HEADER, g("1", "منى أحمد", "G4", "dad@x.test", "mom@x.test"), g("2", "عمر أحمد", "G1", "dad@x.test"), g("3", "ليلى حسن", "G4", "p3@x.test"), g("4", "كريم سعيد", "G4", "p4@x.test")]), "mode=commit&createMissingUnits=1");
  const sec = await importFile(o.token, "sections", csv([["courseCode", "courseName", "term", "sectionName", "staff"], ["M4", "رياضيات", "الترم الأول", "4/A", "t1@x.test"], ["S4", "علوم", "الترم الأول", "4/B", "t2@x.test"]]));
  expect(sec.status).toBe(201);
  const en = await importFile(o.token, "enrollments", csv([["studentNo", "courseCode", "term", "sectionName"], ["1", "M4", "الترم الأول", "4/A"], ["3", "M4", "الترم الأول", "4/A"], ["2", "S4", "الترم الأول", "4/B"], ["4", "S4", "الترم الأول", "4/B"]]));
  expect(en.status).toBe(201);
  const cred = (email: string) => [...tr.body.credentials, ...sr.body.credentials].find((c: any) => c.email === email);
  const ids = Object.fromEntries((await prisma.studentProfile.findMany({ where: { orgId: o.orgId } })).map((p) => [p.studentNo, p.userId]));
  return { o, cred, ids, login: (email: string) => activateLogin(o.code, email, cred(email).password) };
}

describe("مين يشوف أنهي طالب", () => {
  it("المعلم بيشوف طلاب شعبه بس، ومينفعش يفتح طالب من شعبة زميله", async () => {
    const w = await world();
    const t1 = await w.login("t1@x.test");
    const list = await request(app).get("/api/admin/people/students").set(auth(t1));
    expect(list.body.items.map((r: any) => r.studentNo).sort()).toEqual(["1", "3"]);
    expect((await request(app).get(`/api/admin/people/students/${w.ids["1"]}`).set(auth(t1))).status).toBe(200);
    expect((await request(app).get(`/api/admin/people/students/${w.ids["2"]}`).set(auth(t1))).status).toBe(404);
    // المعلم مش بيشوف بيانات اتصال ولي الأمر ولا بيعدّل حالة الطالب
    const d = await request(app).get(`/api/admin/people/students/${w.ids["1"]}`).set(auth(t1));
    expect(JSON.stringify(d.body.guardians)).not.toContain("dad@x.test");
    expect(d.body.guardians.every((x: any) => !("email" in x) && !("phone" in x))).toBe(true);
    expect(d.body.guardians).toHaveLength(2);
    expect((await request(app).post(`/api/admin/people/students/${w.ids["1"]}/status`).set(auth(t1)).send({ status: "withdrawn", reason: "اختبار" })).status).toBe(403);
    expect((await request(app).get("/api/admin/people/students/export.csv").set(auth(t1))).status).toBe(403);
    // شعب المعلم بس
    const secs = await request(app).get("/api/admin/academic/sections").set(auth(t1));
    expect(secs.body.items.map((s: any) => s.name)).toEqual(["4/A"]);
  });

  it("الإدارة بتشوف الكل، والرقم القومي مقنّع، وكل عرض بيتسجّل في التدقيق", async () => {
    const w = await world();
    const list = await request(app).get("/api/admin/people/students").set(auth(w.o.token));
    expect(list.body.total).toBe(4);
    const d = await request(app).get(`/api/admin/people/students/${w.ids["1"]}`).set(auth(w.o.token));
    expect(d.body.nationalId).toBe("**********4567");
    expect(JSON.stringify(d.body)).not.toContain("30501011234567");
    expect(d.body.guardians.map((g: any) => g.email).sort()).toEqual(["dad@x.test", "mom@x.test"]);
    const logs = await prisma.auditLog.findMany({ where: { orgId: w.o.orgId, action: { in: ["student.viewed", "student.listed"] } } });
    expect(logs.length).toBe(2);
    expect(logs.find((l) => l.action === "student.viewed")?.targetId).toBe(w.ids["1"]);
    const csvRes = await request(app).get("/api/admin/people/students/export.csv").set(auth(w.o.token));
    expect(csvRes.text).toContain("منى أحمد");
    expect(csvRes.text).not.toContain("30501011234567");
  });

  it("الطالب بيشوف نفسه بس، ومبيدخلش على صفحات الإدارة", async () => {
    const w = await world();
    const email = (await prisma.user.findUnique({ where: { id: w.ids["1"] } }))!.email;
    const st = await w.login(email);
    const me = await request(app).get("/api/me/profile").set(auth(st));
    expect(me.body).toMatchObject({ name: "منى أحمد", studentNo: "1" });
    expect(me.body.sections.map((s: any) => s.name)).toEqual(["4/A"]);
    expect((await request(app).get("/api/admin/people/students").set(auth(st))).status).toBe(403);
    expect((await request(app).get("/api/me/children").set(auth(st))).status).toBe(403);
  });

  it("أخوين بنفس ولي الأمر، وطالبة بولي أمرين: كل حساب بيشوف أبناءه بس وبعد الموافقة", async () => {
    const w = await world();
    const dad = await w.login("dad@x.test");
    const mom = await w.login("mom@x.test");
    const p3 = await w.login("p3@x.test");

    const dadKids = await request(app).get("/api/me/children").set(auth(dad));
    expect(dadKids.body.items.map((k: any) => k.name).sort()).toEqual(["عمر أحمد", "منى أحمد"]);
    expect(dadKids.body.items.every((k: any) => k.consentRequired && k.unit === null)).toBe(true);
    expect((await request(app).get("/api/me/children").set(auth(mom))).body.items.map((k: any) => k.name)).toEqual(["منى أحمد"]);

    // قبل الموافقة: الاسم بس
    const blocked = await request(app).get(`/api/me/children/${w.ids["1"]}`).set(auth(dad));
    expect(blocked.status).toBe(403);
    // مفيش حد يفتح ابن غيره
    expect((await request(app).get(`/api/me/children/${w.ids["1"]}`).set(auth(p3))).status).toBe(404);
    expect((await request(app).post(`/api/me/children/${w.ids["1"]}/consent`).set(auth(p3)).send({ kind: "data_processing", granted: true })).status).toBe(404);
    expect((await request(app).get(`/api/me/children/${w.ids["3"]}`).set(auth(dad))).status).toBe(404);

    // الأب بيوافق، الأم لسه لأ: كل واحد موافقته لوحدها
    expect((await request(app).post(`/api/me/children/${w.ids["1"]}/consent`).set(auth(dad)).send({ kind: "data_processing", granted: true })).status).toBe(200);
    const ok = await request(app).get(`/api/me/children/${w.ids["1"]}`).set(auth(dad));
    expect(ok.status).toBe(200);
    expect(ok.body.sections[0]).toMatchObject({ name: "4/A", course: "رياضيات" });
    expect(ok.body.sections[0].staff[0]).toMatchObject({ name: "معلمة أولى" });
    expect(JSON.stringify(ok.body)).not.toMatch(/nationalId|30501011234567/);
    expect((await request(app).get(`/api/me/children/${w.ids["1"]}`).set(auth(mom))).status).toBe(403);
    // سحب الموافقة بيقفل تاني، وكله متسجّل
    await request(app).post(`/api/me/children/${w.ids["1"]}/consent`).set(auth(dad)).send({ kind: "data_processing", granted: false });
    expect((await request(app).get(`/api/me/children/${w.ids["1"]}`).set(auth(dad))).status).toBe(403);
    const acts = (await prisma.auditLog.findMany({ where: { orgId: w.o.orgId, action: { startsWith: "consent" } }, orderBy: { at: "asc" } })).map((l) => l.action);
    expect(acts).toEqual(["consent.granted", "consent.withdrawn"]);
    const consent = await prisma.consent.findFirst({ where: { studentId: w.ids["1"] } });
    expect(consent?.version).toBe("unreviewed");
  });

  it("الإدارة بتسجّل موافقة ورقية، ومينفعش لولي أمر مش مرتبط بالطالب", async () => {
    const w = await world();
    const dad = await prisma.user.findFirst({ where: { orgId: w.o.orgId, email: "dad@x.test" } });
    const p3 = await prisma.user.findFirst({ where: { orgId: w.o.orgId, email: "p3@x.test" } });
    expect((await request(app).post(`/api/admin/people/students/${w.ids["1"]}/consent`).set(auth(w.o.token)).send({ guardianId: p3!.id, kind: "data_processing", granted: true })).status).toBe(404);
    expect((await request(app).post(`/api/admin/people/students/${w.ids["1"]}/consent`).set(auth(w.o.token)).send({ guardianId: dad!.id, kind: "data_processing", granted: true })).status).toBe(200);
    const log = await prisma.auditLog.findFirst({ where: { action: "consent.granted" } });
    expect(log?.meta).toMatchObject({ via: "paper" });
  });

  it("مؤسسة تانية مش بتشوف أي طالب ولا ولي أمر", async () => {
    const w = await world();
    const other = await schoolFixture("B", "b@b.test");
    expect((await request(app).get("/api/admin/people/students").set(auth(other.token))).body.total).toBe(0);
    expect((await request(app).get(`/api/admin/people/students/${w.ids["1"]}`).set(auth(other.token))).status).toBe(404);
    expect((await request(app).post(`/api/admin/people/students/${w.ids["1"]}/status`).set(auth(other.token)).send({ status: "withdrawn", reason: "اختبار" })).status).toBe(404);
    // ولا يضيف طالب مؤسسة A في شعبة عنده
    const c = await request(app).post("/api/admin/academic/courses").set(auth(other.token)).send({ schoolId: other.schoolId, code: "X", name: "Xx" });
    const s = await request(app).post("/api/admin/academic/sections").set(auth(other.token)).send({ schoolId: other.schoolId, termId: other.termId, courseId: c.body.id, name: "s" });
    expect((await request(app).post(`/api/admin/academic/sections/${s.body.id}/enroll`).set(auth(other.token)).send({ studentId: w.ids["1"] })).status).toBe(400);
  });
});

describe("حالة الطالب والترقية", () => {
  it("تخرج: التسجيلات بتكتمل والحساب شغال. انسحاب: الحساب بيتوقف والجلسات بتتلغي", async () => {
    const w = await world();
    const e1 = (await prisma.user.findUnique({ where: { id: w.ids["1"] } }))!.email;
    const e2 = (await prisma.user.findUnique({ where: { id: w.ids["2"] } }))!.email;
    const s2 = await w.login(e2);
    expect((await request(app).post(`/api/admin/people/students/${w.ids["1"]}/status`).set(auth(w.o.token)).send({ status: "graduated" })).status).toBe(400); // السبب إجباري
    await request(app).post(`/api/admin/people/students/${w.ids["1"]}/status`).set(auth(w.o.token)).send({ status: "graduated", reason: "تخرج دفعة 2026" });
    expect((await prisma.enrollment.findFirst({ where: { studentId: w.ids["1"] } }))?.status).toBe("completed");
    expect((await prisma.user.findUnique({ where: { id: w.ids["1"] } }))?.status).toBe("active");
    await request(app).post(`/api/admin/people/students/${w.ids["2"]}/status`).set(auth(w.o.token)).send({ status: "withdrawn", reason: "انتقل لمدرسة أخرى" });
    expect((await request(app).get("/api/me/profile").set(auth(s2))).status).toBe(401);
    expect((await request(app).post("/api/auth/login").send({ orgId: w.o.code, email: e2, password: STRONG })).status).toBe(401);
    void e1;
    const log = await prisma.auditLog.findFirst({ where: { action: "student.status_changed", targetId: w.ids["2"] } });
    expect(log?.meta).toMatchObject({ status: "withdrawn", reason: "انتقل لمدرسة أخرى" });
  });

  it("ترقية صف كامل لصف تاني (جوه نطاقك بس)", async () => {
    const w = await world();
    const units = await request(app).get("/api/admin/academic/units").set(auth(w.o.token));
    const g4 = units.body.items.find((u: any) => u.name === "G4").id;
    const g5 = (await request(app).post("/api/admin/academic/units").set(auth(w.o.token)).send({ schoolId: w.o.schoolId, kind: "grade", name: "G5" })).body.id;
    const r = await request(app).post("/api/admin/people/students/promote").set(auth(w.o.token)).send({ fromUnitId: g4, toUnitId: g5 });
    expect(r.body.promoted).toBe(3);
    expect(await prisma.studentProfile.count({ where: { orgId: w.o.orgId, unitId: g5 } })).toBe(3);
    const other = await schoolFixture("B", "b@b.test");
    expect((await request(app).post("/api/admin/people/students/promote").set(auth(other.token)).send({ fromUnitId: g4, toUnitId: g5 })).status).toBe(400);
  });
});
