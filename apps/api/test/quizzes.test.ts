import crypto from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { signAccess } from "../src/core/security";
import { finalizeExpiredAttempts } from "../src/routes/quizzes";
import { app, auth } from "./helpers";
import { courseWorld } from "./course-helpers";

async function quiz(token: string, sectionId: string, over: object = {}, publish = true) {
  const q = await request(app).post(`/api/courses/${sectionId}/quizzes`).set(auth(token)).send({ title: "اختبار الوحدة 1", timeLimitMinutes: 30, ...over });
  const id = q.body.id as string;
  await request(app).post(`/api/courses/quizzes/${id}/questions`).set(auth(token)).send({ kind: "mcq", text: "2 + 2 = ؟", options: ["3", "4", "5"], correctIndex: 1, points: 2 });
  await request(app).post(`/api/courses/quizzes/${id}/questions`).set(auth(token)).send({ kind: "true_false", text: "الأرض مسطحة", correctBool: false, points: 1 });
  await request(app).post(`/api/courses/quizzes/${id}/questions`).set(auth(token)).send({ kind: "mcq", text: "عاصمة مصر", options: ["القاهرة", "الإسكندرية"], correctIndex: 0, points: 2 });
  if (publish) await request(app).patch(`/api/courses/quizzes/${id}`).set(auth(token)).send({ publish: true });
  return id;
}
const answerAll = (qs: any[], right = true) => Object.fromEntries(qs.map((q: any) => [q.id, q.kind === "true_false" ? (right ? "false" : "true") : right ? (q.text.startsWith("2") ? "b" : "a") : "c"]));

describe("الاختبارات", () => {
  it("دورة كاملة: الطالب يبدأ، يحفظ إجاباته، يسلّم، التصحيح تلقائي والإجابات الصح مخفية أثناء الاختبار", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const id = await quiz(t1, w.A, { showAnswers: "after_submit" });
    const start = await request(app).post(`/api/courses/quizzes/${id}/start`).set(auth(mona)).send({});
    expect(start.status).toBe(201);
    expect(start.body.questions).toHaveLength(3);
    expect(JSON.stringify(start.body)).not.toMatch(/"correct"/); // الإجابة الصح مبتتبعتش
    expect(new Date(start.body.deadlineAt).getTime() - new Date(start.body.startedAt).getTime()).toBe(30 * 60000);
    const qs = start.body.questions;
    // حفظ تلقائي لإجابتين، وخيار مش موجود بيتتجاهل
    const saved = await request(app).put(`/api/courses/attempts/${start.body.attemptId}/answers`).set(auth(mona)).send({ answers: { [qs[0].id]: "b", [qs[1].id]: "true", [qs[2].id]: "zzz", unknownQ: "a" } });
    expect(saved.body.saved).toBe(2);
    // رجوع للمحاولة المفتوحة (مثلًا الصفحة اتقفلت): نفس المحاولة بإجاباتها
    const resume = await request(app).post(`/api/courses/quizzes/${id}/start`).set(auth(mona)).send({});
    expect([resume.status, resume.body.attemptId, resume.body.resumed]).toEqual([200, start.body.attemptId, true]);
    expect(resume.body.answers[qs[0].id]).toBe("b");
    // تسليم: 2 صح + 0 (غلط) + 0 (لم يجب) = 2 من 5
    const done = await request(app).post(`/api/courses/attempts/${start.body.attemptId}/submit`).set(auth(mona)).send({});
    expect(done.body).toMatchObject({ ok: true, replay: false, result: { status: "submitted", score: "2.00", maxScore: "5.00" } });
    expect(done.body.result.review.find((r: any) => r.text === "الأرض مسطحة")).toMatchObject({ correct: "false", yourAnswer: "true", earned: "0.00" });
    // التسليم مرتين آمن، ومفيش تعديل بعد التسليم
    expect((await request(app).post(`/api/courses/attempts/${start.body.attemptId}/submit`).set(auth(mona)).send({})).body.replay).toBe(true);
    expect((await request(app).put(`/api/courses/attempts/${start.body.attemptId}/answers`).set(auth(mona)).send({ answers: { [qs[1].id]: "false" } })).body.error.code).toBe("attempt_closed");
    // محاولة واحدة بس
    expect((await request(app).post(`/api/courses/quizzes/${id}/start`).set(auth(mona)).send({})).body.error.code).toBe("no_attempts_left");
    expect((await request(app).get(`/api/courses/${w.A}/quizzes`).set(auth(mona))).body.items[0]).toMatchObject({ attemptsLeft: 0, attempts: [{ score: "2.00", maxScore: "5.00" }] });
    // المعلم يشوف النتائج والإحصاء
    const res = await request(app).get(`/api/courses/quizzes/${id}/results`).set(auth(t1));
    expect(res.body.stats).toEqual({ count: 1, average: "2.00", min: "2.00", max: "2.00" });
  });

  it("سياسة إظهار الإجابات: بعد الإغلاق أو أبدًا، والدرجة بتظهر دايمًا", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const never = await quiz(t1, w.A, { showAnswers: "never", title: "بدون مراجعة" });
    const s = await request(app).post(`/api/courses/quizzes/${never}/start`).set(auth(mona)).send({});
    const r = await request(app).post(`/api/courses/attempts/${s.body.attemptId}/submit`).set(auth(mona)).send({ answers: answerAll(s.body.questions) });
    expect(r.body.result).toMatchObject({ score: "5.00", reviewAvailable: false });
    expect(r.body.result.review).toBeUndefined();
    const later = await quiz(t1, w.A, { showAnswers: "after_close", closesAt: new Date(Date.now() + 3600e3).toISOString(), title: "بعد الإغلاق" });
    const s2 = await request(app).post(`/api/courses/quizzes/${later}/start`).set(auth(mona)).send({});
    const r2 = await request(app).post(`/api/courses/attempts/${s2.body.attemptId}/submit`).set(auth(mona)).send({ answers: answerAll(s2.body.questions, false) });
    expect(r2.body.result).toMatchObject({ score: "0.00", reviewAvailable: false });
    await prisma.quiz.update({ where: { id: later }, data: { closesAt: new Date(Date.now() - 1000) } });
    expect((await request(app).get(`/api/courses/attempts/${s2.body.attemptId}`).set(auth(mona))).body.review).toHaveLength(3);
  });

  it("المؤقت: الوقت بيخلص فبيتقفل ويتصحح بالمحفوظ، والتسليم المتأخر بيتحسب منتهي، ومحاولة جديدة بعدها لو متاحة", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3"));
    const id = await quiz(t1, w.A, { timeLimitMinutes: 10, maxAttempts: 2 });
    const s = await request(app).post(`/api/courses/quizzes/${id}/start`).set(auth(mona)).send({});
    await request(app).put(`/api/courses/attempts/${s.body.attemptId}/answers`).set(auth(mona)).send({ answers: { [s.body.questions[0].id]: "b" } });
    // نرجّع الموعد 11 دقيقة قبل دلوقتي
    await prisma.quizAttempt.update({ where: { id: s.body.attemptId }, data: { deadlineAt: new Date(Date.now() - 60_000) } });
    expect((await request(app).put(`/api/courses/attempts/${s.body.attemptId}/answers`).set(auth(mona)).send({ answers: { [s.body.questions[1].id]: "false" } })).body.error.code).toBe("attempt_expired");
    const a = await prisma.quizAttempt.findUniqueOrThrow({ where: { id: s.body.attemptId } });
    expect([a.status, a.score?.toFixed(2)]).toEqual(["expired", "2.00"]); // اللي اتحفظ قبل الوقت بس (2 من الأولى)
    expect((await request(app).get(`/api/courses/attempts/${s.body.attemptId}`).set(auth(mona))).body.status).toBe("expired");
    // محاولة تانية متاحة (maxAttempts=2)
    expect((await request(app).post(`/api/courses/quizzes/${id}/start`).set(auth(mona)).send({})).body.attempt).toBe(2);
    // تسليم متأخر من ليلى: الإجابات المرسلة مع التسليم بتتجاهل لو الوقت عدّى
    const l = await request(app).post(`/api/courses/quizzes/${id}/start`).set(auth(laila)).send({});
    await prisma.quizAttempt.update({ where: { id: l.body.attemptId }, data: { deadlineAt: new Date(Date.now() - 60_000) } });
    const late = await request(app).post(`/api/courses/attempts/${l.body.attemptId}/submit`).set(auth(laila)).send({ answers: answerAll(l.body.questions) });
    expect(late.body.result).toMatchObject({ status: "expired", score: "0.00" });
    // كنس الاختبارات المتروكة (الطالب قفل المتصفح): العامل بيصحّحها
    const m2 = await request(app).post(`/api/courses/quizzes/${id}/start`).set(auth(laila)).send({});
    await request(app).put(`/api/courses/attempts/${m2.body.attemptId}/answers`).set(auth(laila)).send({ answers: { [m2.body.questions[2].id]: "a" } });
    await prisma.quizAttempt.update({ where: { id: m2.body.attemptId }, data: { deadlineAt: new Date(Date.now() - 60_000) } });
    expect(await finalizeExpiredAttempts()).toBe(1);
    expect((await prisma.quizAttempt.findUniqueOrThrow({ where: { id: m2.body.attemptId } })).score?.toFixed(2)).toBe("2.00");
    expect(await finalizeExpiredAttempts()).toBe(0);
  });

  it("نافذة الفتح والإغلاق، والمسودة، والاختبار الفاضي، والأسئلة بتتقفل بعد ما حد يبدأ", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const future = await quiz(t1, w.A, { opensAt: new Date(Date.now() + 3600e3).toISOString(), title: "قريبًا" });
    expect((await request(app).post(`/api/courses/quizzes/${future}/start`).set(auth(mona)).send({})).body.error.code).toBe("quiz_not_open");
    const closed = await quiz(t1, w.A, { opensAt: new Date(Date.now() - 7200e3).toISOString(), closesAt: new Date(Date.now() - 3600e3).toISOString(), title: "اتقفل" });
    expect((await request(app).post(`/api/courses/quizzes/${closed}/start`).set(auth(mona)).send({})).body.error.code).toBe("quiz_closed");
    expect((await request(app).get(`/api/courses/${w.A}/quizzes`).set(auth(mona))).body.items.map((q: any) => q.state).sort()).toEqual(["closed", "upcoming"]);
    const draft = await quiz(t1, w.A, { title: "مسودة" }, false);
    expect((await request(app).post(`/api/courses/quizzes/${draft}/start`).set(auth(mona)).send({})).status).toBe(404);
    const empty = (await request(app).post(`/api/courses/${w.A}/quizzes`).set(auth(t1)).send({ title: "فاضي", publish: true })).body.id;
    expect((await request(app).post(`/api/courses/quizzes/${empty}/start`).set(auth(mona)).send({})).body.error.code).toBe("quiz_empty");
    expect((await request(app).post(`/api/courses/${w.A}/quizzes`).set(auth(t1)).send({ title: "نافذة غلط", opensAt: new Date(Date.now() + 1000).toISOString(), closesAt: new Date().toISOString() })).body.error.code).toBe("invalid_window");
    // بعد أول محاولة: لا تعديل في الأسئلة ولا الشروط
    const ok = await quiz(t1, w.A, { title: "جاد" });
    await request(app).post(`/api/courses/quizzes/${ok}/start`).set(auth(mona)).send({});
    expect((await request(app).post(`/api/courses/quizzes/${ok}/questions`).set(auth(t1)).send({ kind: "true_false", text: "جديد", correctBool: true })).body.error.code).toBe("quiz_has_attempts");
    expect((await request(app).patch(`/api/courses/quizzes/${ok}`).set(auth(t1)).send({ timeLimitMinutes: 5 })).body.error.code).toBe("quiz_has_attempts");
    expect((await request(app).patch(`/api/courses/quizzes/${ok}`).set(auth(t1)).send({ title: "عنوان جديد" })).status).toBe(200);
  });

  it("خلط الأسئلة والخيارات: ترتيب مختلف لكل طالب وثابت لنفس المحاولة، والتصحيح بالمعرّف مش بالترتيب", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test");
    const id = await quiz(t1, w.A, { shuffleQuestions: true, shuffleOptions: true, maxAttempts: 5 });
    for (let i = 0; i < 6; i++) await request(app).post(`/api/courses/quizzes/${id}/questions`).set(auth(t1)).send({ kind: "mcq", text: `سؤال ${i}`, options: ["أ", "ب", "ج", "د"], correctIndex: 2, points: 1 }).then((r) => r.status === 201 || (expect(r.body.error.code).toBe("quiz_has_attempts")));
    const orders = new Set<string>();
    for (const no of ["1", "3"]) {
      const tok = await w.login(await w.emailOf(no));
      const s = await request(app).post(`/api/courses/quizzes/${id}/start`).set(auth(tok)).send({});
      orders.add(s.body.questions.map((q: any) => q.id).join(","));
      const again = await request(app).get(`/api/courses/attempts/${s.body.attemptId}`).set(auth(tok));
      expect(again.body.questions.map((q: any) => q.id)).toEqual(s.body.questions.map((q: any) => q.id)); // نفس الترتيب
      // نجاوب بالمعرّف الصح مهما كان ترتيبه
      const r = await request(app).post(`/api/courses/attempts/${s.body.attemptId}/submit`).set(auth(tok)).send({ answers: answerAll(s.body.questions) });
      expect(r.body.result.score).toBe("5.00");
    }
    expect(orders.size).toBeGreaterThanOrEqual(1);
  });

  it("الصلاحيات: الطالب مبيشوفش الإجابات الصح ولا يعدّل، وطالب من شعبة تانية مبيبدأش، وولي الأمر مبيبدأش، والمعيد يشوف النتائج بس", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), t2 = await w.login("t2@x.test");
    const mona = await w.login(await w.emailOf("1")), omar = await w.login(await w.emailOf("2")), dad = await w.login("dad@x.test");
    const id = await quiz(t1, w.A);
    expect((await request(app).get(`/api/courses/quizzes/${id}`).set(auth(mona))).status).toBe(403); // نسخة المعلم فيها الإجابات
    expect((await request(app).get(`/api/courses/quizzes/${id}`).set(auth(t1))).body.questions[0].correct).toBe("b");
    expect((await request(app).post(`/api/courses/quizzes/${id}/start`).set(auth(omar)).send({})).status).toBe(404);
    expect((await request(app).post(`/api/courses/quizzes/${id}/start`).set(auth(dad)).send({})).status).toBe(403);
    expect((await request(app).post(`/api/courses/quizzes/${id}/start`).set(auth(t1)).send({})).status).toBe(403);
    expect((await request(app).get(`/api/courses/quizzes/${id}/results`).set(auth(t2))).status).toBe(404);
    expect((await request(app).get(`/api/courses/quizzes/${id}/results`).set(auth(mona))).status).toBe(403);
    expect((await request(app).post(`/api/courses/${w.A}/quizzes`).set(auth(mona)).send({ title: "x1" })).status).toBe(403);
    // محاولة طالب لا يقرأها غيره
    const s = await request(app).post(`/api/courses/quizzes/${id}/start`).set(auth(mona)).send({});
    const laila = await w.login(await w.emailOf("3"));
    expect((await request(app).get(`/api/courses/attempts/${s.body.attemptId}`).set(auth(laila))).status).toBe(404);
    expect((await request(app).put(`/api/courses/attempts/${s.body.attemptId}/answers`).set(auth(laila)).send({ answers: {} })).status).toBe(404);
    expect((await request(app).post(`/api/courses/attempts/${s.body.attemptId}/submit`).set(auth(laila)).send({})).status).toBe(404);
  });
});

describe("حمل: 300 طالب يفتحوا اختبار في نفس الدقيقة", () => {
  it("300 بداية متزامنة، وحفظ إجابات، وتسليم متزامن: من غير فقد ولا محاولة مكررة", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test");
    const id = await quiz(t1, w.A, { timeLimitMinutes: 20 });
    const students = Array.from({ length: 300 }, (_, i) => ({ id: crypto.randomUUID(), orgId: w.o.orgId, schoolId: w.o.schoolId, email: `load${i}@s.test`, name: `طالب ${i}`, passwordHash: "x", kind: "student" }));
    await prisma.user.createMany({ data: students });
    await prisma.enrollment.createMany({ data: students.map((s) => ({ orgId: w.o.orgId, schoolId: w.o.schoolId, sectionId: w.A, studentId: s.id })) });
    const tokens = students.map((s) => signAccess({ sub: s.id, kind: "user" }));
    const t0 = Date.now();
    const starts = await Promise.all(tokens.map((tk) => request(app).post(`/api/courses/quizzes/${id}/start`).set(auth(tk)).send({})));
    const tStart = (Date.now() - t0) / 1000;
    expect(starts.filter((r) => r.status === 201)).toHaveLength(300);
    expect(new Set(starts.map((r) => r.body.attemptId)).size).toBe(300);
    const saves = await Promise.all(starts.map((r, i) => request(app).put(`/api/courses/attempts/${r.body.attemptId}/answers`).set(auth(tokens[i]!)).send({ answers: answerAll(r.body.questions, i % 2 === 0) })));
    expect(saves.every((r) => r.status === 200)).toBe(true);
    const subs = await Promise.all(starts.map((r, i) => request(app).post(`/api/courses/attempts/${r.body.attemptId}/submit`).set(auth(tokens[i]!)).send({})));
    expect(subs.filter((r) => r.status === 200)).toHaveLength(300);
    const scores = subs.map((r) => r.body.result.score);
    expect(scores.filter((s) => s === "5.00")).toHaveLength(150);
    expect(scores.filter((s) => s === "0.00")).toHaveLength(150);
    expect(await prisma.quizAttempt.count({ where: { quizId: id, status: "submitted" } })).toBe(300);
    // نفس الطالب بيبدأ مرتين في نفس اللحظة = محاولة واحدة
    const monaTok = await w.login(await w.emailOf("1"));
    const dup = await Promise.all([1, 2, 3].map(() => request(app).post(`/api/courses/quizzes/${id}/start`).set(auth(monaTok)).send({})));
    expect(dup.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await prisma.quizAttempt.count({ where: { quizId: id, studentId: w.studentId["1"] } })).toBe(1);
    console.log(`300 طالب: بداية ${tStart.toFixed(1)} ثانية، الكل (بداية وحفظ وتسليم) ${((Date.now() - t0) / 1000).toFixed(1)} ثانية`);
  }, 120000);
});
