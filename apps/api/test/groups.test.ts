import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth } from "./helpers";
import { courseWorld } from "./course-helpers";

describe("مجموعات ومشاريع جماعية (L11)", () => {
  it("المعلم ينشئ مجموعة، قيود العضوية، والطالب يشوف مجموعته بس", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3"));
    const ids = [w.studentId["1"]!, w.studentId["3"]!];
    expect((await request(app).post(`/api/courses/${w.A}/groups`).set(auth(mona)).send({ name: "ج", studentIds: ids })).status).toBe(403);
    // عمر مش مسجّل في 4/A
    expect((await request(app).post(`/api/courses/${w.A}/groups`).set(auth(t1)).send({ name: "ج", studentIds: [w.studentId["2"]!] })).body.error.code).toBe("student_not_enrolled");
    const g = await request(app).post(`/api/courses/${w.A}/groups`).set(auth(t1)).send({ name: "الفريق الأول", studentIds: ids });
    expect(g.status).toBe(201);
    // نفس الطالبة في مجموعة تانية مرفوض
    expect((await request(app).post(`/api/courses/${w.A}/groups`).set(auth(t1)).send({ name: "فريق 2", studentIds: [ids[0]!] })).body.error.code).toBe("student_in_group");
    const mine = await request(app).get(`/api/courses/${w.A}/groups`).set(auth(laila));
    expect(mine.body.items).toHaveLength(1);
    expect(mine.body.items[0].members).toHaveLength(2);
  });

  it("تسليم جماعي ينسخ لكل الأعضاء والتصحيح فردي، ومن غير مجموعة مرفوض", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3"));
    const a = await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title: "مشروع", maxPoints: 100, groupMode: true, publish: true });
    // قبل تكوين المجموعة
    expect((await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(mona)).send({ text: "عمل الفريق" })).body.error.code).toBe("no_group");
    await request(app).post(`/api/courses/${w.A}/groups`).set(auth(t1)).send({ name: "فريق", studentIds: [w.studentId["1"]!, w.studentId["3"]!] });
    const sub = await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(mona)).send({ text: "عمل الفريق" });
    expect(sub.status).toBe(201);
    const rows = await prisma.submission.findMany({ where: { assignmentId: a.body.id } });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.groupId && r.submittedBy === w.studentId["1"])).toBe(true);
    // ليلى (العضوة التانية) تلاقي تسليمها
    expect((await request(app).get(`/api/courses/assignments/${a.body.id}/mine`).set(auth(laila))).body.submissions).toHaveLength(1);
    // تسليم تاني من العضوة التانية مرفوض (متسلّم بالفعل للمجموعة)
    expect((await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(laila)).send({ text: "تاني" })).body.error.code).toBe("already_submitted");
    // تصحيح فردي بدرجتين مختلفتين
    const [r1, r2] = rows;
    await request(app).post(`/api/courses/submissions/${r1!.id}/grade`).set(auth(t1)).send({ score: 90, returnToStudent: true });
    await request(app).post(`/api/courses/submissions/${r2!.id}/grade`).set(auth(t1)).send({ score: 70, returnToStudent: true });
    const scores = (await prisma.submission.findMany({ where: { assignmentId: a.body.id } })).map((r) => Number(r.score)).sort();
    expect(scores).toEqual([70, 90]);
  });
});
