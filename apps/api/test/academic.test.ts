import request from "supertest";
import { describe, expect, it } from "vitest";
import { app, auth, loginAs, makeOrg, makeUser } from "./helpers";
import { csv, importFile, schoolFixture, STUDENT_HEADER } from "./people-helpers";

describe("الهيكل الأكاديمي", () => {
  it("السنة والترم: التواريخ لازم منطقية والترم جوه السنة", async () => {
    const o = await makeOrg("A", "a@a.test");
    const bad = await request(app).post("/api/admin/academic/years").set(auth(o.token)).send({ name: "x1", startsOn: "2027-01-01", endsOn: "2026-01-01" });
    expect(bad.status).toBe(400);
    const y = await request(app).post("/api/admin/academic/years").set(auth(o.token)).send({ name: "2026/2027", startsOn: "2026-09-01", endsOn: "2027-06-30", isCurrent: true });
    expect(y.status).toBe(201);
    const out = await request(app).post("/api/admin/academic/terms").set(auth(o.token)).send({ yearId: y.body.id, name: "T1", startsOn: "2026-08-01", endsOn: "2027-01-20" });
    expect(out.status).toBe(400);
    // سنة تانية "حالية" بتلغي الأولى
    await request(app).post("/api/admin/academic/years").set(auth(o.token)).send({ name: "2027/2028", startsOn: "2027-09-01", endsOn: "2028-06-30", isCurrent: true });
    const list = await request(app).get("/api/admin/academic/years").set(auth(o.token));
    expect(list.body.items.filter((x: any) => x.isCurrent).map((x: any) => x.name)).toEqual(["2027/2028"]);
  });

  it("وحدات هرمية (كلية ثم قسم) وتكرار الاسم مرفوض", async () => {
    const o = await makeOrg("A", "a@a.test");
    const f = await request(app).post("/api/admin/academic/units").set(auth(o.token)).send({ schoolId: o.schoolId, kind: "faculty", name: "كلية الهندسة" });
    expect(f.status).toBe(201);
    const d = await request(app).post("/api/admin/academic/units").set(auth(o.token)).send({ schoolId: o.schoolId, kind: "department", name: "حاسبات", parentId: f.body.id });
    expect(d.status).toBe(201);
    expect((await request(app).post("/api/admin/academic/units").set(auth(o.token)).send({ schoolId: o.schoolId, kind: "faculty", name: "كلية الهندسة" })).status).toBe(409);
  });

  it("عزل: مؤسسة B مش بتستخدم وحدات ولا ترم ولا شعب A", async () => {
    const a = await schoolFixture("A", "a@a.test");
    const b = await schoolFixture("B", "b@b.test");
    const unitA = await request(app).post("/api/admin/academic/units").set(auth(a.token)).send({ schoolId: a.schoolId, kind: "grade", name: "G4" });
    const courseA = await request(app).post("/api/admin/academic/courses").set(auth(a.token)).send({ schoolId: a.schoolId, code: "M4", name: "Math" });
    const secA = await request(app).post("/api/admin/academic/sections").set(auth(a.token)).send({ schoolId: a.schoolId, termId: a.termId, courseId: courseA.body.id, name: "4/A" });
    expect(secA.status).toBe(201);
    // B يستخدم unit/term/course بتوع A
    const courseB = await request(app).post("/api/admin/academic/courses").set(auth(b.token)).send({ schoolId: b.schoolId, code: "M4", name: "Math" });
    expect((await request(app).post("/api/admin/academic/courses").set(auth(b.token)).send({ schoolId: b.schoolId, unitId: unitA.body.id, code: "X1", name: "Xx" })).status).toBe(400);
    expect((await request(app).post("/api/admin/academic/sections").set(auth(b.token)).send({ schoolId: b.schoolId, termId: a.termId, courseId: courseB.body.id, name: "s" })).status).toBe(400);
    expect((await request(app).post("/api/admin/academic/sections").set(auth(b.token)).send({ schoolId: b.schoolId, termId: b.termId, courseId: courseB.body.id, unitId: unitA.body.id, name: "s" })).status).toBe(400);
    expect((await request(app).post("/api/admin/academic/sections").set(auth(b.token)).send({ schoolId: a.schoolId, termId: b.termId, courseId: courseA.body.id, name: "s" })).status).toBe(403);
    // ولا يتعامل مع شعبة A بالـid
    expect((await request(app).post(`/api/admin/academic/sections/${secA.body.id}/staff`).set(auth(b.token)).send({ userId: "x", role: "teacher" })).status).toBe(404);
    expect((await request(app).post(`/api/admin/academic/sections/${secA.body.id}/enroll`).set(auth(b.token)).send({ studentId: "x" })).status).toBe(404);
    expect((await request(app).get("/api/admin/academic/sections").set(auth(b.token))).body.items).toEqual([]);
    // الترم من مؤسسة تانية مش بيتعرض في السنوات
    expect((await request(app).get("/api/admin/academic/years").set(auth(b.token))).body.items.map((y: any) => y.id)).not.toContain(a.yearId);
  });

  it("شعبة سكشن لازم أب من نفس المقرر والترم، والسعة بتحمي من التسجيل المتزامن", async () => {
    const o = await schoolFixture();
    const c = await request(app).post("/api/admin/academic/courses").set(auth(o.token)).send({ schoolId: o.schoolId, code: "CS101", name: "Intro", creditHours: 3 });
    const noParent = await request(app).post("/api/admin/academic/sections").set(auth(o.token)).send({ schoolId: o.schoolId, termId: o.termId, courseId: c.body.id, kind: "tutorial", name: "T1" });
    expect(noParent.status).toBe(400);
    const lec = await request(app).post("/api/admin/academic/sections").set(auth(o.token)).send({ schoolId: o.schoolId, termId: o.termId, courseId: c.body.id, kind: "lecture", name: "L1" });
    const tut = await request(app).post("/api/admin/academic/sections").set(auth(o.token)).send({ schoolId: o.schoolId, termId: o.termId, courseId: c.body.id, kind: "tutorial", name: "T1", parentId: lec.body.id, capacity: 1 });
    expect(tut.status).toBe(201);
    // طالبين يتسجلوا في نفس اللحظة والسعة 1
    const rows = [STUDENT_HEADER, ["1", "طالب أول", "G4", "", "", "", "", "ولي 1", "g1@x.test", "", "", "", "", "", ""], ["2", "طالب ثان", "G4", "", "", "", "", "ولي 2", "g2@x.test", "", "", "", "", "", ""]];
    expect((await importFile(o.token, "students", csv(rows), "mode=commit&createMissingUnits=1")).status).toBe(201);
    const list = await request(app).get("/api/admin/people/students").set(auth(o.token));
    const ids = list.body.items.map((r: any) => r.id);
    const res = await Promise.all(ids.map((id: string) => request(app).post(`/api/admin/academic/sections/${tut.body.id}/enroll`).set(auth(o.token)).send({ studentId: id })));
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it("مدير فرع مش بيعدّل شعبة فرع تاني في نفس المؤسسة", async () => {
    const a = await schoolFixture();
    const s2 = await request(app).post("/api/admin/schools").set(auth(a.token)).send({ name: "فرع 2" });
    const c2 = await request(app).post("/api/admin/academic/courses").set(auth(a.token)).send({ schoolId: s2.body.id, code: "C2", name: "Course2" });
    const sec2 = await request(app).post("/api/admin/academic/sections").set(auth(a.token)).send({ schoolId: s2.body.id, termId: a.termId, courseId: c2.body.id, name: "x" });
    const m1 = await makeUser(a, "m1@a.test", "school_admin", a.schoolId);
    const t1 = await loginAs(a.orgId, "m1@a.test", m1.password);
    expect((await request(app).post(`/api/admin/academic/sections/${sec2.body.id}/enroll`).set(auth(t1)).send({ studentId: "x" })).status).toBe(403);
    expect((await request(app).get("/api/admin/academic/sections").set(auth(t1))).body.items).toEqual([]);
    expect((await request(app).post("/api/admin/academic/years").set(auth(t1)).send({ name: "x1", startsOn: "2026-09-01", endsOn: "2027-06-30" })).status).toBe(403);
  });
});
