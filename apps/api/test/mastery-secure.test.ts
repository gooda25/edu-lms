import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth } from "./helpers";
import { courseWorld } from "./course-helpers";

async function objective(t1: string, A: string, code: string, title = "هدف") {
  const r = await request(app).post(`/api/courses/${A}/objectives`).set(auth(t1)).send({ code, title });
  return r.body.id as string;
}
async function quizWith(t1: string, A: string, n: number, over: object = {}, objectiveId?: string) {
  const q = await request(app).post(`/api/courses/${A}/quizzes`).set(auth(t1)).send({ title: "بنك", ...over });
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = await request(app).post(`/api/courses/quizzes/${q.body.id}/questions`).set(auth(t1)).send({ kind: "true_false", text: `س${i}`, correctBool: true, points: 1 });
    ids.push(r.body.id);
    if (objectiveId) await request(app).patch(`/api/courses/quiz-questions/${r.body.id}/objective`).set(auth(t1)).send({ objectiveId });
  }
  await request(app).patch(`/api/courses/quizzes/${q.body.id}`).set(auth(t1)).send({ publish: true });
  return { id: q.body.id as string, ids };
}

describe("الإتقان (L1)", () => {
  it("أهداف المقرر: صلاحيات، كود فريد، وربط الأسئلة والتكليفات", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    expect((await request(app).post(`/api/courses/${w.A}/objectives`).set(auth(mona)).send({ code: "X", title: "هدف" })).status).toBe(403);
    const o1 = await objective(t1, w.A, "M4.1", "الكسور");
    expect((await request(app).post(`/api/courses/${w.A}/objectives`).set(auth(t1)).send({ code: "M4.1", title: "تاني" })).body.error.code).toBe("objective_code_taken");
    const list = await request(app).get(`/api/courses/${w.A}/objectives`).set(auth(mona));
    expect(list.body.items.map((o: any) => o.code)).toEqual(["M4.1"]);
    // ربط تكليف بهدف من مقرر تاني مرفوض
    const bad = await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title: "تكليف", maxPoints: 10, objectiveId: "nope" });
    expect(bad.status).toBe(404);
    const ok = await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title: "تكليف", maxPoints: 10, objectiveId: o1, publish: true });
    expect(ok.status).toBe(201);
    // مؤسسة تانية مبتشوفش الهدف
    const other = await courseWorld();
    const ot = await other.login("t1@x.test");
    expect((await request(app).patch(`/api/courses/objectives/${o1}`).set(auth(ot)).send({ title: "x" })).status).toBe(404);
  });

  it("تقرير الإتقان من الاختبارات والتكليفات، والمستويات من إعدادات المنصة، والخصوصية", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3")), dad = await w.login("dad@x.test");
    const o1 = await objective(t1, w.A, "M4.1", "الكسور");
    const o2 = await objective(t1, w.A, "M4.2", "الهندسة");
    const qz = await quizWith(t1, w.A, 4, {}, o1);
    // منى تجاوب 3 من 4 صح => 75% (متقن عند الافتراضي 70)
    const st = await request(app).post(`/api/courses/quizzes/${qz.id}/start`).set(auth(mona));
    const answers = Object.fromEntries(st.body.questions.map((q: any, i: number) => [q.id, i < 3 ? "true" : "false"]));
    await request(app).post(`/api/courses/attempts/${st.body.attemptId}/submit`).set(auth(mona)).send({ answers });
    // تكليف على الهدف التاني: منى 20 من 100 => 20% (بداية)
    const a = await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title: "هندسة", maxPoints: 100, objectiveId: o2, publish: true });
    const sub = await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(mona)).send({ text: "ح" });
    await request(app).post(`/api/courses/submissions/${sub.body.id}/grade`).set(auth(t1)).send({ score: 20, returnToStudent: true });

    const mine = await request(app).get(`/api/courses/${w.A}/mastery`).set(auth(mona));
    expect(mine.body.rows).toHaveLength(1); // الطالب يشوف نفسه بس
    const cells = Object.fromEntries(mine.body.rows[0].objectives.map((c: any) => [c.objectiveId, c]));
    expect([cells[o1].percent, cells[o1].level]).toEqual([75, "proficient"]);
    expect([cells[o2].percent, cells[o2].level]).toEqual([20, "beginning"]);

    const staff = await request(app).get(`/api/courses/${w.A}/mastery`).set(auth(t1));
    expect(staff.body.rows).toHaveLength(2); // منى وليلى
    const lailaRow = staff.body.rows.find((r: any) => r.student.id === w.studentId["3"]);
    expect(lailaRow.objectives.every((c: any) => c.level === "none" && c.evidence === 0)).toBe(true);
    expect(staff.body.summary.find((s: any) => s.objectiveId === o1).levels).toMatchObject({ proficient: 1, none: 1 });
    // ولي أمر ليلى مايشوفش منى
    expect((await request(app).get(`/api/courses/${w.A}/mastery`).set(auth(laila))).body.rows).toHaveLength(1);
    // تغيير الحدود من إعدادات المنصة يغيّر المستوى (مفيش رقم ثابت في الكود)
    await prisma.platformSetting.upsert({ where: { key: "mastery.proficientPercent" }, create: { key: "mastery.proficientPercent", value: 90 }, update: { value: 90 } });
    const again = await request(app).get(`/api/courses/${w.A}/mastery`).set(auth(mona));
    expect(again.body.rows[0].objectives.find((c: any) => c.objectiveId === o1).level).toBe("developing");
    await prisma.platformSetting.delete({ where: { key: "mastery.proficientPercent" } });
    void dad;
  });
});

describe("اختبارات آمنة (L6)", () => {
  it("سحب عشوائي من البنك: كل طالب يخد العدد المطلوب، ثابت لنفس المحاولة، والدرجة على المسحوب بس", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3"));
    const qz = await quizWith(t1, w.A, 10, { drawCount: 4 });
    const s1 = await request(app).post(`/api/courses/quizzes/${qz.id}/start`).set(auth(mona));
    expect(s1.body.questions).toHaveLength(4);
    const again = await request(app).post(`/api/courses/quizzes/${qz.id}/start`).set(auth(mona));
    expect(again.body.questions.map((q: any) => q.id)).toEqual(s1.body.questions.map((q: any) => q.id));
    const s2 = await request(app).post(`/api/courses/quizzes/${qz.id}/start`).set(auth(laila));
    expect(s2.body.questions).toHaveLength(4);
    // إجابة سؤال خارج المسحوب بتتجاهل
    const drawn = new Set(s1.body.questions.map((q: any) => q.id));
    const outside = qz.ids.find((id) => !drawn.has(id))!;
    const put = await request(app).put(`/api/courses/attempts/${s1.body.attemptId}/answers`).set(auth(mona)).send({ answers: { [outside]: "true", [s1.body.questions[0].id]: "true" } });
    expect(put.body.saved).toBe(1);
    const done = await request(app).post(`/api/courses/attempts/${s1.body.attemptId}/submit`).set(auth(mona)).send({});
    expect([done.body.result.score, done.body.result.maxScore]).toEqual(["1.00", "4.00"]);
  });

  it("الوضع الآمن: تسجيل المخالفات وتسليم تلقائي عند الحد، وماينفعش لاختبار عادي", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const plain = await quizWith(t1, w.A, 2);
    const p = await request(app).post(`/api/courses/quizzes/${plain.id}/start`).set(auth(mona));
    expect((await request(app).post(`/api/courses/attempts/${p.body.attemptId}/violations`).set(auth(mona)).send({ kind: "blur" })).body.error.code).toBe("not_secure_quiz");

    const qz = await quizWith(t1, w.A, 3, { lockdown: true, autoSubmitAfter: 3 });
    const s = await request(app).post(`/api/courses/quizzes/${qz.id}/start`).set(auth(mona));
    expect(s.body.lockdown).toBe(true);
    expect((await request(app).post(`/api/courses/attempts/${s.body.attemptId}/violations`).set(auth(mona)).send({ kind: "teleport" })).status).toBe(400);
    const v1 = await request(app).post(`/api/courses/attempts/${s.body.attemptId}/violations`).set(auth(mona)).send({ kind: "blur" });
    expect([v1.body.count, v1.body.submitted]).toEqual([1, false]);
    await request(app).post(`/api/courses/attempts/${s.body.attemptId}/violations`).set(auth(mona)).send({ kind: "paste" });
    const v3 = await request(app).post(`/api/courses/attempts/${s.body.attemptId}/violations`).set(auth(mona)).send({ kind: "fullscreen_exit" });
    expect([v3.body.count, v3.body.submitted]).toEqual([3, true]);
    expect((await prisma.quizAttempt.findUniqueOrThrow({ where: { id: s.body.attemptId } })).status).toBe("submitted");
    // المعلم يشوف عدد المخالفات
    const res = await request(app).get(`/api/courses/quizzes/${qz.id}/results`).set(auth(t1));
    expect(res.body.students[0].violations).toBe(3);
    // بعد التسليم مفيش تسجيل جديد
    expect((await request(app).post(`/api/courses/attempts/${s.body.attemptId}/violations`).set(auth(mona)).send({ kind: "blur" })).body.submitted).toBe(true);
  });

  it("شروط الاختبار الآمن مقفولة بعد ما طالب يبدأ", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const qz = await quizWith(t1, w.A, 3);
    await request(app).post(`/api/courses/quizzes/${qz.id}/start`).set(auth(mona));
    expect((await request(app).patch(`/api/courses/quizzes/${qz.id}`).set(auth(t1)).send({ lockdown: true })).body.error.code).toBe("quiz_has_attempts");
  });
});

describe("توصيات المذاكرة (L2)", () => {
  it("الأهداف الضعيفة بدروسها اللي ماتكملتش، والمتقنة مش بتظهر، والمعلم مايدخلش", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), dad = await w.login("dad@x.test");
    const o1 = await objective(t1, w.A, "M4.1", "الكسور"), o2 = await objective(t1, w.A, "M4.2", "الهندسة");
    const m = await request(app).post(`/api/courses/${w.A}/modules`).set(auth(t1)).send({ title: "وحدة", publish: true });
    const l1 = await request(app).post(`/api/courses/modules/${m.body.id}/lessons`).set(auth(t1)).send({ title: "درس الكسور", kind: "text", body: "ن", objectiveId: o1, publish: true });
    await request(app).post(`/api/courses/modules/${m.body.id}/lessons`).set(auth(t1)).send({ title: "درس الهندسة", kind: "text", body: "ن", objectiveId: o2, publish: true });
    expect((await request(app).post(`/api/courses/modules/${m.body.id}/lessons`).set(auth(t1)).send({ title: "درس غلط", kind: "text", body: "ن", objectiveId: "nope" })).status).toBe(404);
    // منى تفشل في هدف الكسور (0 من 2) وتتقن الهندسة (2 من 2)
    const qz = await quizWith(t1, w.A, 2, {}, o1);
    const q2 = await quizWith(t1, w.A, 2, {}, o2);
    for (const [q, ans] of [[qz, "false"], [q2, "true"]] as const) {
      const st = await request(app).post(`/api/courses/quizzes/${q.id}/start`).set(auth(mona));
      await request(app).post(`/api/courses/attempts/${st.body.attemptId}/submit`).set(auth(mona)).send({ answers: Object.fromEntries(st.body.questions.map((x: any) => [x.id, ans])) });
    }
    const r = await request(app).get(`/api/courses/${w.A}/recommendations`).set(auth(mona));
    expect(r.body.items).toHaveLength(1);
    expect([r.body.items[0].objective.code, r.body.items[0].level, r.body.items[0].lessons.map((l: any) => l.title)]).toEqual(["M4.1", "beginning", ["درس الكسور"]]);
    // بعد إكمال الدرس مابقاش موصى بيه
    await request(app).post(`/api/courses/lessons/${l1.body.id}/complete`).set(auth(mona)).send({ done: true });
    expect((await request(app).get(`/api/courses/${w.A}/recommendations`).set(auth(mona))).body.items[0].lessons).toHaveLength(0);
    // المعلم مش طالب ولا ولي أمر
    expect((await request(app).get(`/api/courses/${w.A}/recommendations`).set(auth(t1))).status).toBe(403);
    void dad;
  });
});
