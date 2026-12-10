import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { processDue } from "../src/services/notifications/engine";
import { app, auth } from "./helpers";
import { activateLogin, courseWorld, PDF, uploadFile } from "./course-helpers";

const mk = (token: string, sectionId: string, over: object = {}) => request(app).post(`/api/courses/${sectionId}/assignments`).set(auth(token)).send({ title: "واجب الجبر", instructions: "حل التمارين", maxPoints: 20, publish: true, ...over });

describe("التكليفات والتسليم والتصحيح", () => {
  it("دورة كاملة: المعلم ينشئ وينشر، الطالب يسلّم نص، المعلم يصحّح، الدرجة مخفية لحد التسليم للطالب", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const a = await mk(t1, w.A);
    expect(a.status).toBe(201);
    const list = await request(app).get(`/api/courses/${w.A}/assignments`).set(auth(mona));
    expect(list.body.items[0]).toMatchObject({ title: "واجب الجبر", maxPoints: "20.00", mySubmission: null });
    const sub = await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(mona)).send({ text: "إجابتي: 42" });
    expect(sub.body).toMatchObject({ attempt: 1, late: false });
    expect((await request(app).get(`/api/courses/${w.A}/assignments`).set(auth(mona))).body.items[0].mySubmission).toMatchObject({ attempt: 1, graded: false, score: null });
    // المعلم يشوف التسليمات ومين ما سلّمش
    const all = await request(app).get(`/api/courses/assignments/${a.body.id}/submissions`).set(auth(t1));
    expect(all.body.submissions).toHaveLength(1);
    expect(all.body.missing.map((m: any) => m.name)).toEqual(["ليلى حسن"]);
    // تصحيح من غير تسليم للطالب: الطالب لسه مش شايف الدرجة
    const g = await request(app).post(`/api/courses/submissions/${sub.body.id}/grade`).set(auth(t1)).send({ score: 17.5, feedback: "ممتاز، راجع الخطوة 3" });
    expect(g.body.result).toEqual({ score: "17.50", rawScore: "17.50", latePenaltyPercent: 0 });
    let mine = await request(app).get(`/api/courses/assignments/${a.body.id}/mine`).set(auth(mona));
    expect(mine.body.submissions[0].score).toBeUndefined();
    expect(mine.body.submissions[0].feedback).toBeUndefined();
    // تسليم الدرجات للطلاب
    expect((await request(app).post(`/api/courses/assignments/${a.body.id}/return`).set(auth(t1)).send({})).body.result.returned).toBe(1);
    mine = await request(app).get(`/api/courses/assignments/${a.body.id}/mine`).set(auth(mona));
    expect(mine.body.submissions[0]).toMatchObject({ score: "17.50", feedback: "ممتاز، راجع الخطوة 3" });
    expect((await request(app).get(`/api/courses/${w.A}/assignments`).set(auth(mona))).body.items[0].mySubmission).toMatchObject({ graded: true, score: "17.50" });
    expect(await prisma.auditLog.count({ where: { action: "submission.graded" } })).toBe(1);
  });

  it("إشعار للطلاب وأولياء الأمور عند النشر وعند التصحيح، من غير تكرار", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const a = await mk(t1, w.A);
    // الطالبين منى وليلى + أولياء أمورهم (dad لمنى، p3 لليلى)
    const titles = async (email: string) => (await prisma.notification.findMany({ where: { recipient: { email } }, orderBy: { createdAt: "asc" } })).map((n) => n.title);
    expect(await titles(await w.emailOf("1"))).toEqual(["تكليف جديد"]);
    expect(await titles("dad@x.test")).toEqual(["تكليف جديد"]); // عمر مش في الشعبة، بس منى فيها
    expect(await titles(await w.emailOf("2"))).toEqual([]);
    const sub = await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(mona)).send({ text: "إجابة" });
    await request(app).post(`/api/courses/submissions/${sub.body.id}/grade`).set(auth(t1)).send({ score: 15, returnToStudent: true });
    expect(await titles(await w.emailOf("1"))).toEqual(["تكليف جديد", "تم تصحيح التكليف"]);
    expect(await titles("dad@x.test")).toEqual(["تكليف جديد", "تم تصحيح التكليف"]);
    expect(await titles("p3@x.test")).toEqual(["تكليف جديد"]); // ليلى ماسلّمتش
    // النشر تاني مبيبعتش تاني
    await request(app).patch(`/api/courses/assignments/${a.body.id}`).set(auth(t1)).send({ publish: true });
    expect(await titles(await w.emailOf("1"))).toHaveLength(2);
    await processDue();
  });

  it("المسودة مخفية، والمتأخر بيتخصم منه نسبة من إعدادات المعلم، ومنع التأخير بيقفل التسليم", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3"));
    const draft = await mk(t1, w.A, { publish: false, title: "مسودة" });
    expect((await request(app).get(`/api/courses/${w.A}/assignments`).set(auth(mona))).body.items).toEqual([]);
    expect((await request(app).post(`/api/courses/assignments/${draft.body.id}/submit`).set(auth(mona)).send({ text: "x" })).status).toBe(404);
    const past = new Date(Date.now() - 3600e3).toISOString();
    const late = await mk(t1, w.A, { dueAt: past, latePenaltyPercent: 20, title: "متأخر" });
    const lastOne = await mk(t1, w.A, { dueAt: past, allowLate: false, title: "مقفول" });
    const s = await request(app).post(`/api/courses/assignments/${late.body.id}/submit`).set(auth(mona)).send({ text: "متأخرة" });
    expect(s.body.late).toBe(true);
    expect((await request(app).post(`/api/courses/assignments/${lastOne.body.id}/submit`).set(auth(laila)).send({ text: "x" })).body.error.code).toBe("submission_closed");
    // 18 من 20 بخصم 20% = 14.40
    const g = await request(app).post(`/api/courses/submissions/${s.body.id}/grade`).set(auth(t1)).send({ score: 18 });
    expect(g.body.result).toEqual({ score: "14.40", rawScore: "18.00", latePenaltyPercent: 20 });
    // حد أقصى للدرجة
    expect((await request(app).post(`/api/courses/submissions/${s.body.id}/grade`).set(auth(t1)).send({ score: 20.01 })).body.error.code).toBe("score_exceeds_max");
    expect((await request(app).post(`/api/courses/submissions/${s.body.id}/grade`).set(auth(t1)).send({ score: -1 })).status).toBe(400);
    // دقة عشرية: 0.1 + 0.2 كلها Decimal
    await request(app).post(`/api/courses/submissions/${s.body.id}/grade`).set(auth(t1)).send({ score: 0.3 });
    expect((await prisma.submission.findUniqueOrThrow({ where: { id: s.body.id } })).score?.toFixed(2)).toBe("0.24");
  });

  it("إعادة التسليم: ممنوعة افتراضيًا، ولما تتفعّل بتضيف محاولة والأحدث هو المعتمد", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const once = await mk(t1, w.A, { title: "مرة واحدة" });
    await request(app).post(`/api/courses/assignments/${once.body.id}/submit`).set(auth(mona)).send({ text: "1" });
    expect((await request(app).post(`/api/courses/assignments/${once.body.id}/submit`).set(auth(mona)).send({ text: "2" })).body.error.code).toBe("already_submitted");
    const multi = await mk(t1, w.A, { title: "أكتر من مرة", allowResubmit: true });
    await request(app).post(`/api/courses/assignments/${multi.body.id}/submit`).set(auth(mona)).send({ text: "أول" });
    const second = await request(app).post(`/api/courses/assignments/${multi.body.id}/submit`).set(auth(mona)).send({ text: "تاني" });
    expect(second.body.attempt).toBe(2);
    const subs = await request(app).get(`/api/courses/assignments/${multi.body.id}/submissions`).set(auth(t1));
    expect(subs.body.submissions).toHaveLength(1);
    expect(subs.body.submissions[0]).toMatchObject({ attempt: 2, text: "تاني" });
    expect((await request(app).get(`/api/courses/assignments/${multi.body.id}/mine`).set(auth(mona))).body.submissions.map((s: any) => s.attempt)).toEqual([2, 1]);
    // تسليمين متزامنين = رقمين مختلفين من غير تعارض
    const [a, b] = await Promise.all([1, 2].map((i) => request(app).post(`/api/courses/assignments/${multi.body.id}/submit`).set(auth(mona)).send({ text: "متزامن " + i })));
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(new Set([a.body.attempt, b.body.attempt]).size).toBe(2);
  });

  it("نوع التسليم والملفات: نصي بس / ملفات بس، والملف لازم يكون ملف الطالب نفسه بغرض تسليم، والمعلم يقدر يشوفه", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3"));
    const textOnly = await mk(t1, w.A, { submissionType: "text", title: "نصي" });
    const filesOnly = await mk(t1, w.A, { submissionType: "file", title: "ملفات" });
    expect((await request(app).post(`/api/courses/assignments/${textOnly.body.id}/submit`).set(auth(mona)).send({ fileIds: ["x"] })).body.error.code).toBe("files_not_allowed");
    expect((await request(app).post(`/api/courses/assignments/${filesOnly.body.id}/submit`).set(auth(mona)).send({ text: "x" })).body.error.code).toBe("text_not_allowed");
    expect((await request(app).post(`/api/courses/assignments/${filesOnly.body.id}/submit`).set(auth(mona)).send({})).body.error.code).toBe("empty_submission");
    const mine = await uploadFile(mona, w.A, "submission", "حل.pdf", PDF());
    expect(mine.done!.status).toBe(201);
    // ملف ليلى مينفعش تستخدمه منى، وملف الدرس (purpose مختلف) كمان لأ
    const lailaFile = await uploadFile(laila, w.A, "submission", "ليلى.pdf", PDF());
    expect((await request(app).post(`/api/courses/assignments/${filesOnly.body.id}/submit`).set(auth(mona)).send({ fileIds: [lailaFile.fileId] })).body.error.code).toBe("file_not_found");
    const lessonFile = await uploadFile(t1, w.A, "lesson", "درس.pdf", PDF());
    expect((await request(app).post(`/api/courses/assignments/${filesOnly.body.id}/submit`).set(auth(mona)).send({ fileIds: [lessonFile.fileId] })).body.error.code).toBe("file_not_found");
    const ok = await request(app).post(`/api/courses/assignments/${filesOnly.body.id}/submit`).set(auth(mona)).send({ fileIds: [mine.fileId] });
    expect(ok.status).toBe(201);
    // الوصول للملف: المعلم وصاحبه آه، زميلتها لأ
    expect((await request(app).get(`/api/files/${mine.fileId}/link`).set(auth(t1))).status).toBe(200);
    expect((await request(app).get(`/api/files/${mine.fileId}/link`).set(auth(mona))).status).toBe(200);
    expect((await request(app).get(`/api/files/${mine.fileId}/link`).set(auth(laila))).status).toBe(404);
    expect((await request(app).get(`/api/files/${mine.fileId}/link`).set(auth(await w.login("t2@x.test")))).status).toBe(404);
  });

  it("المعيد يصحّح طلاب سكشنه بس، ومعلم شعبة تانية مبيشوفش، والطالب مبيصحّحش", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), t2 = await w.login("t2@x.test");
    const mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3"));
    const a = await mk(t1, w.A);
    const s1 = await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(mona)).send({ text: "منى" });
    const s2 = await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(laila)).send({ text: "ليلى" });
    // معيد: سكشن فرعي من شعبة A. منى في السكشن T1، وليلى في T2
    const ta = (await request(app).post("/api/admin/import/teachers?mode=commit").set(auth(w.o.token)).set("content-type", "text/csv").send("name,email\nمعيد أول,ta@x.test\n")).body.credentials[0];
    const taUser = await prisma.user.findFirstOrThrow({ where: { email: "ta@x.test" } });
    const course = await prisma.course.findFirstOrThrow({ where: { code: "M4" } });
    const secA = await prisma.section.findUniqueOrThrow({ where: { id: w.A } });
    const t1sec = await prisma.section.create({ data: { orgId: secA.orgId, schoolId: secA.schoolId, termId: secA.termId, courseId: course.id, kind: "tutorial", name: "T1", parentId: w.A, staff: { create: { userId: taUser.id, role: "ta" } } } });
    const t2sec = await prisma.section.create({ data: { orgId: secA.orgId, schoolId: secA.schoolId, termId: secA.termId, courseId: course.id, kind: "tutorial", name: "T2", parentId: w.A } });
    await prisma.enrollment.createMany({ data: [{ orgId: secA.orgId, schoolId: secA.schoolId, sectionId: t1sec.id, studentId: w.studentId["1"]! }, { orgId: secA.orgId, schoolId: secA.schoolId, sectionId: t2sec.id, studentId: w.studentId["3"]! }] });
    const taTok = await activateLogin(w.o.code, "ta@x.test", ta.password);
    const view = await request(app).get(`/api/courses/assignments/${a.body.id}/submissions`).set(auth(taTok));
    expect(view.status).toBe(200);
    expect(view.body.submissions.map((s: any) => s.student.name)).toEqual(["منى أحمد"]); // سكشنه بس
    expect((await request(app).post(`/api/courses/submissions/${s1.body.id}/grade`).set(auth(taTok)).send({ score: 10 })).status).toBe(200);
    expect((await request(app).post(`/api/courses/submissions/${s2.body.id}/grade`).set(auth(taTok)).send({ score: 10 })).status).toBe(404); // ليلى في T2
    // المعيد مبيعدّلش المحتوى
    expect((await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(taTok)).send({ title: "x1", maxPoints: 5 })).status).toBe(403);
    expect((await request(app).post(`/api/courses/${w.A}/modules`).set(auth(taTok)).send({ title: "x" })).status).toBe(403);
    expect((await request(app).get(`/api/courses/assignments/${a.body.id}/submissions`).set(auth(t2))).status).toBe(404);
    expect((await request(app).get(`/api/courses/assignments/${a.body.id}/submissions`).set(auth(mona))).status).toBe(403);
    expect((await request(app).post(`/api/courses/submissions/${s1.body.id}/grade`).set(auth(mona)).send({ score: 20 })).status).toBe(403);
    expect((await request(app).post(`/api/courses/submissions/${s1.body.id}/grade`).set(auth(t2)).send({ score: 20 })).status).toBe(404);
  });
});
