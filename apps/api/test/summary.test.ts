import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth } from "./helpers";
import { courseWorld } from "./course-helpers";

const day = 864e5;
const mk = (token: string, sectionId: string, title: string, dueAt: Date) => request(app).post(`/api/courses/${sectionId}/assignments`).set(auth(token)).send({ title, maxPoints: 10, publish: true, dueAt: dueAt.toISOString() });

describe("ملخص الطالب وولي الأمر", () => {
  it("متأخر وقادم ودرجات، وولي الأمر بيشوف ابنه بعد الموافقة بس", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), dad = await w.login("dad@x.test");
    const now = Date.now();
    const late = await mk(t1, w.A, "واجب متأخر", new Date(now - 2 * day));
    const soon = await mk(t1, w.A, "واجب قريب", new Date(now + 2 * day));
    const done = await mk(t1, w.A, "واجب اتسلّم", new Date(now - 1 * day));
    expect([late, soon, done].map((r) => r.status)).toEqual([201, 201, 201]);
    // مفيش تكليف مسودة في الملخص
    await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title: "مسودة", maxPoints: 10, dueAt: new Date(now - day).toISOString() });
    const sub = await request(app).post(`/api/courses/assignments/${done.body.id}/submit`).set(auth(mona)).send({ text: "حل" });
    await request(app).post(`/api/courses/submissions/${sub.body.id}/grade`).set(auth(t1)).send({ score: 8, returnToStudent: true });

    const me = await request(app).get("/api/me/summary").set(auth(mona));
    expect(me.status).toBe(200);
    expect(me.body.overdue.map((a: any) => a.title)).toEqual(["واجب متأخر"]);
    expect(me.body.upcoming.map((a: any) => a.title)).toEqual(["واجب قريب"]);
    expect(me.body.recentGrades[0]).toMatchObject({ title: "واجب اتسلّم", score: "8.00", percent: 80 });
    expect(me.body.overdue[0].course).toBe("رياضيات");

    // ولي الأمر: من غير موافقة ممنوع، وبعدها يشوف
    const kid = w.studentId["1"]!;
    expect((await request(app).get(`/api/me/children/${kid}/summary`).set(auth(dad))).status).toBe(403);
    expect((await request(app).get("/api/me/overview").set(auth(dad))).body.items).toHaveLength(0);
    await request(app).post(`/api/me/children/${kid}/consent`).set(auth(dad)).send({ kind: "data_processing", granted: true });
    const g = await request(app).get(`/api/me/children/${kid}/summary`).set(auth(dad));
    expect(g.status).toBe(200);
    expect(g.body.student.name).toBe("منى أحمد");
    expect(g.body.overdue).toHaveLength(1);
    const ov = await request(app).get("/api/me/overview").set(auth(dad));
    expect(ov.body.items).toEqual([{ id: kid, name: "منى أحمد", overdue: 1, upcoming: 1, recentGrades: 1 }]);
    expect(await prisma.auditLog.count({ where: { action: "student.viewed" } })).toBeGreaterThan(0);

    // مش ابنه: 404. وطالب مش ولي أمر: ممنوع
    expect((await request(app).get(`/api/me/children/${w.studentId["3"]}/summary`).set(auth(dad))).status).toBe(404);
    expect((await request(app).get("/api/me/overview").set(auth(mona))).status).toBe(403);
    expect((await request(app).get("/api/me/summary").set(auth(dad))).status).toBe(403);
  });

  it("طالب تاني ما يشوفش ملخص طالب", async () => {
    const w = await courseWorld();
    const layla = await w.login(await w.emailOf("3"));
    expect((await request(app).get(`/api/me/children/${w.studentId["1"]}/summary`).set(auth(layla))).status).toBe(403);
  });
});

describe("الحضور في الملخص", () => {
  it("آخر 30 يوم من سجل SMS: عدّ الحالات وآخر الغياب، وبيختفي لو مفيش سجلات، وولي الأمر بنفس شرط الموافقة", async () => {
    const w = await courseWorld();
    const mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3")), dad = await w.login("dad@x.test");
    expect((await request(app).get("/api/me/summary").set(auth(mona))).body.attendance).toBeNull();
    const d = (n: number) => new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z").getTime() - n * day;
    const rec = (n: number, status: string) => ({ orgId: w.o.orgId, classExternalId: "section:S1", studentId: w.studentId["1"]!, date: new Date(d(n)), status });
    await prisma.attendanceRecord.createMany({ data: [rec(1, "present"), rec(2, "absent"), rec(3, "late"), rec(4, "present"), rec(45, "absent")] });
    const a = (await request(app).get("/api/me/summary").set(auth(mona))).body.attendance;
    expect([a.present, a.absent, a.late, a.excused]).toEqual([2, 1, 1, 0]); // اليوم الـ45 برّه آخر 30 يوم
    expect(a.recent.map((r: any) => r.status)).toEqual(["absent", "late"]);
    // طالبة تانية مابتشوفش سجل منى
    expect((await request(app).get("/api/me/summary").set(auth(laila))).body.attendance).toBeNull();
    // ولي الأمر من غير موافقة ممنوع
    expect((await request(app).get(`/api/me/children/${w.studentId["1"]}/summary`).set(auth(dad))).status).toBe(403);
  });
});
