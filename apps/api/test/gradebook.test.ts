import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth } from "./helpers";
import { courseWorld } from "./course-helpers";

const post = (tok: string, path: string, body: object = {}) => request(app).post(path).set(auth(tok)).send(body);

// منى: واجب 15/20 (مسلّم لها) + اختبار 3/5 + مشاركة يدوية 8/10. ليلى: مفيش حاجة.
async function setup(weights: [number, number] | null = [30, 70]) {
  const w = await courseWorld();
  const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3"));
  let hw: string | null = null, ex: string | null = null;
  if (weights) {
    hw = (await post(t1, `/api/courses/${w.A}/categories`, { name: "واجبات", weightPercent: weights[0] })).body.id;
    ex = (await post(t1, `/api/courses/${w.A}/categories`, { name: "اختبارات", weightPercent: weights[1] })).body.id;
  }
  const a = (await post(t1, `/api/courses/${w.A}/assignments`, { title: "واجب 1", maxPoints: 20, publish: true, categoryId: undefined })).body.id;
  const q = (await post(t1, `/api/courses/${w.A}/quizzes`, { title: "اختبار 1" })).body.id;
  await post(t1, `/api/courses/quizzes/${q}/questions`, { kind: "mcq", text: "2+2", options: ["3", "4"], correctIndex: 1, points: 2 });
  await post(t1, `/api/courses/quizzes/${q}/questions`, { kind: "true_false", text: "صح؟", correctBool: true, points: 3 });
  await request(app).patch(`/api/courses/quizzes/${q}`).set(auth(t1)).send({ publish: true });
  const m = (await post(t1, `/api/courses/${w.A}/manual-items`, { title: "مشاركة", maxPoints: 10, publish: true })).body.id;
  if (weights) for (const [kind, id, c] of [["assignment", a, hw], ["quiz", q, ex], ["manual", m, hw]] as const) await request(app).put(`/api/courses/${w.A}/items/${kind}/${id}/category`).set(auth(t1)).send({ categoryId: c });
  // منى تسلّم وتتصحّح وتتسلّم لها
  const sub = (await post(mona, `/api/courses/assignments/${a}/submit`, { text: "حل" })).body.id;
  await post(t1, `/api/courses/submissions/${sub}/grade`, { score: 15, returnToStudent: true });
  const at = (await post(mona, `/api/courses/quizzes/${q}/start`)).body;
  const ans = Object.fromEntries(at.questions.map((x: any) => [x.id, x.kind === "true_false" ? "true" : x.text === "2+2" ? "b" : "a"]));
  await post(mona, `/api/courses/attempts/${at.attemptId}/submit`, { answers: { ...ans, [at.questions.find((x: any) => x.kind === "true_false").id]: "false" } }); // 2 من 5
  await request(app).put(`/api/courses/manual-items/${m}/scores`).set(auth(t1)).send({ scores: [{ studentId: w.studentId["1"], score: 8 }] });
  return { w, t1, mona, laila, a, q, m, hw, ex, sub };
}

describe("دفتر الدرجات", () => {
  it("الأوزان: واجبات 30% واختبارات 70%: ((15+8)/30 × 30 + 2/5 × 70) = 51.00", async () => {
    const s = await setup();
    const gb = (await request(app).get(`/api/courses/${s.w.A}/gradebook`).set(auth(s.t1))).body;
    expect(gb.items.map((i: any) => [i.title, i.maxPoints])).toEqual([["واجب 1", "20.00"], ["اختبار 1", "5.00"], ["مشاركة", "10.00"]]);
    const mona = gb.students.find((x: any) => x.name === "منى أحمد");
    expect(mona.byCategory).toEqual([{ id: s.hw, name: "واجبات", weightPercent: "30.00", percent: "76.67" }, { id: s.ex, name: "اختبارات", weightPercent: "70.00", percent: "40.00" }]);
    expect(mona.total).toBe("51.00"); // 76.666..×0.3 = 23.00 ، 40×0.7 = 28.00
    expect(mona.cells[`a:${s.a}`]).toMatchObject({ score: "15.00", status: "graded" });
    const laila = gb.students.find((x: any) => x.name === "ليلى حسن");
    expect(laila.total).toBeNull();
    expect(laila.cells[`a:${s.a}`].status).toBe("pending");
  });

  it("من غير فئات: مجموع الدرجات ÷ مجموع النهايات. وفئة بدون درجات بتتشال من الحساب، وغير المصنّف بياخد الباقي من 100", async () => {
    const s = await setup(null);
    const gb = (await request(app).get(`/api/courses/${s.w.A}/gradebook`).set(auth(s.t1))).body;
    expect(gb.students.find((x: any) => x.name === "منى أحمد").total).toBe("71.43"); // (15+2+8) ÷ (20+5+10) = 25/35
    // فئة وزنها 50 للاختبارات بس، والباقي (واجب ومشاركة غير مصنفين) بياخد الـ50 الباقية: (50×40 + 50×76.67)/100 ... واجب 15/20 مع مشاركة 8/10 = 23/30
    const c = (await post(s.t1, `/api/courses/${s.w.A}/categories`, { name: "اختبارات", weightPercent: 50 })).body.id;
    await request(app).put(`/api/courses/${s.w.A}/items/quiz/${s.q}/category`).set(auth(s.t1)).send({ categoryId: c });
    const gb2 = (await request(app).get(`/api/courses/${s.w.A}/gradebook`).set(auth(s.t1))).body;
    expect(gb2.students.find((x: any) => x.name === "منى أحمد").total).toBe("58.33"); // (40×50 + 76.67×50)/100
    // فئة «مشروع» 20% لسه من غير درجات: وزنها محجوز، فغير المصنّف ياخد الباقي (30 مش 50): (40×50 + 76.67×30) ÷ 80 = 53.75
    // وفئة من غير درجات بتتشال من المعادلة نفسها فمفيش تصفير ولا مجموع غلط
    await post(s.t1, `/api/courses/${s.w.A}/categories`, { name: "مشروع", weightPercent: 20 });
    expect((await request(app).get(`/api/courses/${s.w.A}/gradebook`).set(auth(s.t1))).body.students.find((x: any) => x.name === "منى أحمد").total).toBe("53.75");
  });

  it("الطالب بيشوف المسلّم له بس: التكليف المصحّح لسه، والعنصر اليدوي غير المنشور، ولي الأمر بعد الموافقة", async () => {
    const s = await setup();
    const t1 = s.t1;
    // تكليف تاني اتصحح من غير تسليم للطالب
    const a2 = (await post(t1, `/api/courses/${s.w.A}/assignments`, { title: "واجب 2", maxPoints: 10, publish: true })).body.id;
    const sub2 = (await post(s.mona, `/api/courses/assignments/${a2}/submit`, { text: "x" })).body.id;
    await post(t1, `/api/courses/submissions/${sub2}/grade`, { score: 10 });
    const hidden = (await post(t1, `/api/courses/${s.w.A}/manual-items`, { title: "مخفي", maxPoints: 5 })).body.id; // مسودة
    await request(app).put(`/api/courses/manual-items/${hidden}/scores`).set(auth(t1)).send({ scores: [{ studentId: s.w.studentId["1"], score: 5 }] });
    const mine = (await request(app).get(`/api/courses/${s.w.A}/my-grades`).set(auth(s.mona))).body;
    expect(mine.items.map((i: any) => i.title)).not.toContain("مخفي");
    expect(mine.items.find((i: any) => i.title === "واجب 2")).toMatchObject({ score: null, status: "submitted" }); // الدرجة لسه مش اتسلّمت
    expect(mine.items.find((i: any) => i.title === "واجب 1")).toMatchObject({ score: "15.00", status: "graded" });
    expect(mine.total).toBe("51.00"); // واجب 2 مش داخل
    await post(t1, `/api/courses/assignments/${a2}/return`);
    expect((await request(app).get(`/api/courses/${s.w.A}/my-grades`).set(auth(s.mona))).body.items.find((i: any) => i.title === "واجب 2").score).toBe("10.00");
    // ولي الأمر
    const dad = await s.w.login("dad@x.test");
    expect((await request(app).get(`/api/courses/${s.w.A}/children/${s.w.studentId["1"]}/grades`).set(auth(dad))).body.error.code).toBe("consent_required");
    await post(dad, `/api/me/children/${s.w.studentId["1"]}/consent`, { kind: "data_processing", granted: true });
    const g = await request(app).get(`/api/courses/${s.w.A}/children/${s.w.studentId["1"]}/grades`).set(auth(dad));
    expect(g.status).toBe(200);
    expect(g.body.items.find((i: any) => i.title === "واجب 1").score).toBe("15.00");
    expect((await request(app).get(`/api/courses/${s.w.A}/children/${s.w.studentId["3"]}/grades`).set(auth(dad))).status).toBe(404); // مش ابنه
    expect((await request(app).get(`/api/courses/${s.w.A}/my-grades`).set(auth(dad))).status).toBe(403);
    expect(await prisma.auditLog.count({ where: { action: "student.viewed", targetId: s.w.studentId["1"] } })).toBeGreaterThanOrEqual(1);
  });

  it("الفئات: مجموع الأوزان ≤ 100، حذف فئة بيشيل ربط عناصرها من غير ما يضيّع الدرجات", async () => {
    const s = await setup();
    expect((await post(s.t1, `/api/courses/${s.w.A}/categories`, { name: "زيادة", weightPercent: 1 })).body.error.code).toBe("weights_exceed_100");
    expect((await request(app).patch(`/api/courses/categories/${s.hw}`).set(auth(s.t1)).send({ weightPercent: 40 })).body.error.code).toBe("weights_exceed_100");
    expect((await request(app).patch(`/api/courses/categories/${s.hw}`).set(auth(s.t1)).send({ weightPercent: 20 })).status).toBe(200);
    // اسم فئة مكرر في نفس الشعبة = تعارض واضح مش خطأ سيرفر
    expect((await post(s.t1, `/api/courses/${s.w.A}/categories`, { name: "واجبات", weightPercent: 5 })).body.error.code).toBe("already_exists");
    await request(app).delete(`/api/courses/categories/${s.hw}`).set(auth(s.t1));
    expect((await prisma.assignment.findUniqueOrThrow({ where: { id: s.a } })).categoryId).toBeNull();
    expect((await prisma.manualGrade.count({ where: { itemId: s.m } }))).toBe(1);
    expect((await request(app).put(`/api/courses/${s.w.A}/items/assignment/${s.a}/category`).set(auth(s.t1)).send({ categoryId: "nope" })).body.error.code).toBe("category_not_found");
  });

  it("دقة عشرية بالـDecimal، حد أقصى للدرجة اليدوية، ومسح الدرجة بـnull، والتسليم المتأخر المفقود", async () => {
    const s = await setup(null);
    const put = (scores: object[]) => request(app).put(`/api/courses/manual-items/${s.m}/scores`).set(auth(s.t1)).send({ scores });
    expect((await put([{ studentId: s.w.studentId["1"], score: 10.01 }])).body.error.code).toBe("score_exceeds_max");
    expect((await put([{ studentId: s.w.studentId["2"], score: 5 }])).status).toBe(404); // عمر مش في الشعبة
    await put([{ studentId: s.w.studentId["1"], score: 0.1 }, { studentId: s.w.studentId["3"], score: 0.2 }]);
    const stored = await prisma.manualGrade.findMany({ where: { itemId: s.m } });
    expect(stored.map((g) => g.score.toFixed(2)).sort()).toEqual(["0.10", "0.20"]);
    await put([{ studentId: s.w.studentId["3"], score: null }]);
    expect(await prisma.manualGrade.count({ where: { itemId: s.m } })).toBe(1);
    // تكليف موعده عدّى وليلى ماسلّمتش = missing (وبيطلع من حساب المجموع)
    const late = (await post(s.t1, `/api/courses/${s.w.A}/assignments`, { title: "فات", maxPoints: 10, publish: true, dueAt: new Date(Date.now() - 3600e3).toISOString() })).body.id;
    const gb = (await request(app).get(`/api/courses/${s.w.A}/gradebook`).set(auth(s.t1))).body;
    expect(gb.students.find((x: any) => x.name === "ليلى حسن").cells[`a:${late}`].status).toBe("missing");
  });

  it("المعيد يشوف طلاب سكشنه بس ويدخل درجات يدوية لهم، والتصدير للمحرر بس ومحمي من حقن الصيغ", async () => {
    const s = await setup();
    const taUser = (await request(app).post("/api/admin/import/teachers?mode=commit").set(auth(s.w.o.token)).set("content-type", "text/csv").send("name,email\nمعيد,ta@x.test\n")).body.credentials[0];
    const ta = await prisma.user.findFirstOrThrow({ where: { email: "ta@x.test" } });
    const secA = await prisma.section.findUniqueOrThrow({ where: { id: s.w.A } });
    const t1sec = await prisma.section.create({ data: { orgId: secA.orgId, schoolId: secA.schoolId, termId: secA.termId, courseId: secA.courseId, kind: "tutorial", name: "T1", parentId: s.w.A, staff: { create: { userId: ta.id, role: "ta" } } } });
    await prisma.enrollment.create({ data: { orgId: secA.orgId, schoolId: secA.schoolId, sectionId: t1sec.id, studentId: s.w.studentId["1"]! } });
    const { activateLogin } = await import("./course-helpers");
    const taTok = await activateLogin(s.w.o.code, "ta@x.test", taUser.password);
    const gb = (await request(app).get(`/api/courses/${s.w.A}/gradebook`).set(auth(taTok))).body;
    expect(gb.students.map((x: any) => x.name)).toEqual(["منى أحمد"]);
    expect((await request(app).put(`/api/courses/manual-items/${s.m}/scores`).set(auth(taTok)).send({ scores: [{ studentId: s.w.studentId["3"], score: 1 }] })).status).toBe(404);
    expect((await request(app).put(`/api/courses/manual-items/${s.m}/scores`).set(auth(taTok)).send({ scores: [{ studentId: s.w.studentId["1"], score: 9 }] })).status).toBe(200);
    expect((await request(app).get(`/api/courses/${s.w.A}/gradebook.csv`).set(auth(taTok))).status).toBe(403);
    expect((await request(app).post(`/api/courses/${s.w.A}/categories`).set(auth(taTok)).send({ name: "x", weightPercent: 1 })).status).toBe(403);
    // التصدير
    await prisma.user.update({ where: { id: s.w.studentId["3"]! }, data: { name: "=HYPERLINK(\"http://evil\")" } });
    const csv = await request(app).get(`/api/courses/${s.w.A}/gradebook.csv`).set(auth(s.t1));
    expect(csv.text).toContain("'=HYPERLINK");
    expect(csv.text).toContain("منى أحمد,15.00,2.00,9.00,");
    expect((await request(app).get(`/api/courses/${s.w.A}/gradebook`).set(auth(s.mona))).status).toBe(403);
    expect((await request(app).get(`/api/courses/${s.w.B}/gradebook`).set(auth(s.t1))).status).toBe(404);
  });
});
