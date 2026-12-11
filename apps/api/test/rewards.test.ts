import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth } from "./helpers";
import { courseWorld } from "./course-helpers";

async function lessonOf(t1: string, A: string) {
  const m = await request(app).post(`/api/courses/${A}/modules`).set(auth(t1)).send({ title: "وحدة", publish: true });
  const l = await request(app).post(`/api/courses/modules/${m.body.id}/lessons`).set(auth(t1)).send({ title: "درس", kind: "text", body: "نص", publish: true });
  return l.body.id as string;
}

describe("النقاط والشارات (L10)", () => {
  it("مقفولة افتراضيًا: مفيش نقاط لحد ما المؤسسة تفعّلها", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const l = await lessonOf(t1, w.A);
    await request(app).post(`/api/courses/lessons/${l}/complete`).set(auth(mona)).send({ done: true });
    const r = await request(app).get("/api/me/rewards").set(auth(mona));
    expect([r.body.enabled, r.body.total, r.body.badges.length]).toEqual([false, 0, 0]);
  });

  it("بعد التفعيل: نقاط الدرس والتسليم والاختبار مرة واحدة لكل مرجع، وشارات، وقيم النقاط من الإعدادات", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), dad = await w.login("dad@x.test");
    await prisma.organization.update({ where: { id: w.o.orgId }, data: { gamification: true } });
    const l = await lessonOf(t1, w.A);
    await request(app).post(`/api/courses/lessons/${l}/complete`).set(auth(mona)).send({ done: true });
    await request(app).post(`/api/courses/lessons/${l}/complete`).set(auth(mona)).send({ done: true }); // تكرار
    let r = await request(app).get("/api/me/rewards").set(auth(mona));
    expect([r.body.total, r.body.activities]).toEqual([5, 1]);
    expect(r.body.badges.map((b: any) => b.code)).toEqual(["first_steps"]);
    // تسليم في الموعد = 10
    const a = await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title: "تكليف", maxPoints: 10, publish: true });
    await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(mona)).send({ text: "ح" });
    // اختبار بدرجة كاملة = 10 + شارة
    const q = await request(app).post(`/api/courses/${w.A}/quizzes`).set(auth(t1)).send({ title: "اختبار" });
    const qq = await request(app).post(`/api/courses/quizzes/${q.body.id}/questions`).set(auth(t1)).send({ kind: "true_false", text: "س", correctBool: true, points: 1 });
    await request(app).patch(`/api/courses/quizzes/${q.body.id}`).set(auth(t1)).send({ publish: true });
    const st = await request(app).post(`/api/courses/quizzes/${q.body.id}/start`).set(auth(mona));
    await request(app).post(`/api/courses/attempts/${st.body.attemptId}/submit`).set(auth(mona)).send({ answers: { [qq.body.id]: "true" } });
    r = await request(app).get("/api/me/rewards").set(auth(mona));
    expect(r.body.total).toBe(25);
    expect(r.body.badges.map((b: any) => b.code).sort()).toEqual(["first_steps", "perfect_quiz"]);
    // تغيير قيمة من إعدادات المنصة
    await prisma.platformSetting.upsert({ where: { key: "gamification.pointsLesson" }, create: { key: "gamification.pointsLesson", value: 7 }, update: { value: 7 } });
    const l2 = await request(app).post(`/api/courses/modules/${(await prisma.lesson.findUniqueOrThrow({ where: { id: l } })).moduleId}/lessons`).set(auth(t1)).send({ title: "درس 2", kind: "text", body: "ن", publish: true });
    await request(app).post(`/api/courses/lessons/${l2.body.id}/complete`).set(auth(mona)).send({ done: true });
    expect((await request(app).get("/api/me/rewards").set(auth(mona))).body.total).toBe(32);
    await prisma.platformSetting.delete({ where: { key: "gamification.pointsLesson" } });
    // ولي الأمر: من غير موافقة ممنوع
    expect((await request(app).get(`/api/me/children/${w.studentId["1"]}/rewards`).set(auth(dad))).body.error?.code).toBe("consent_required");
    // الطالب غير الطلاب مايدخلش
    expect((await request(app).get("/api/me/rewards").set(auth(t1))).status).toBe(403);
  });
});
