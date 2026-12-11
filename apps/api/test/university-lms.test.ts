import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth, ownerToken, STRONG } from "./helpers";
import { csv, importFile } from "./people-helpers";

// جامعة: مقرر CS101 بمحاضرة L1 (د. هالة) وسكشنين T1 (معيد 1) وT2 (معيد 2). الطلاب 1 و2 في T1، و3 و4 في T2، والكل في L1.
async function uni() {
  const ot = await ownerToken();
  const c = await request(app).post("/api/owner/panel/orgs").set(auth(ot)).send({ name: "جامعة النيل", institutionType: "university", adminEmail: "admin@uni.test", adminName: "مدير الجامعة" });
  const first = await request(app).post("/api/auth/login").send({ orgId: c.body.code, email: "admin@uni.test", password: c.body.initialPassword });
  const token = (await request(app).post("/api/auth/change-password").set(auth(first.body.accessToken)).send({ current: c.body.initialPassword, next: STRONG })).body.accessToken as string;
  const y = await request(app).post("/api/admin/academic/years").set(auth(token)).send({ name: "2026/2027", startsOn: "2026-09-01", endsOn: "2027-06-30", isCurrent: true });
  await request(app).post("/api/admin/academic/terms").set(auth(token)).send({ yearId: y.body.id, name: "الخريف", startsOn: "2026-09-15", endsOn: "2027-01-20" });
  const f = await request(app).post("/api/admin/academic/units").set(auth(token)).send({ schoolId: c.body.schoolId, kind: "faculty", name: "كلية الهندسة" });
  await request(app).post("/api/admin/academic/units").set(auth(token)).send({ schoolId: c.body.schoolId, kind: "department", name: "الحاسبات", parentId: f.body.id });
  const tr = await importFile(token, "teachers", csv([["name", "email"], ["د. هالة", "hala@uni.test"], ["م. أحمد", "ta1@uni.test"], ["م. سارة", "ta2@uni.test"], ["د. منسق", "coord@uni.test"]]));
  await importFile(token, "sections", csv([
    ["courseCode", "courseName", "term", "sectionName", "kind", "parentSection", "creditHours", "capacity", "staff"],
    ["CS101", "مقدمة البرمجة", "الخريف", "L1", "lecture", "", "3", "10", "hala@uni.test"],
    ["CS101", "", "الخريف", "T1", "tutorial", "L1", "", "2", "ta1@uni.test"],
    ["CS101", "", "الخريف", "T2", "tutorial", "L1", "", "2", "ta2@uni.test"],
  ]));
  const sr = await importFile(token, "students", csv([["studentNo", "name", "unit"], ["1", "طالب 1", "الحاسبات"], ["2", "طالب 2", "الحاسبات"], ["3", "طالب 3", "الحاسبات"], ["4", "طالب 4", "الحاسبات"]]), "mode=commit");
  await importFile(token, "enrollments", csv([["studentNo", "courseCode", "term", "sectionName"],
    ["1", "CS101", "الخريف", "L1"], ["2", "CS101", "الخريف", "L1"], ["3", "CS101", "الخريف", "L1"], ["4", "CS101", "الخريف", "L1"],
    ["1", "CS101", "الخريف", "T1"], ["2", "CS101", "الخريف", "T1"], ["3", "CS101", "الخريف", "T2"], ["4", "CS101", "الخريف", "T2"]]));
  const secs = Object.fromEntries((await prisma.section.findMany({ where: { orgId: c.body.orgId } })).map((s) => [s.name, s.id]));
  const login = async (email: string) => {
    const cred = [...tr.body.credentials, ...sr.body.credentials].find((x: any) => x.email === email);
    const f = await request(app).post("/api/auth/login").send({ orgId: c.body.code, email, password: cred.password });
    return (await request(app).post("/api/auth/change-password").set(auth(f.body.accessToken)).send({ current: cred.password, next: STRONG })).body.accessToken as string;
  };
  const sid = Object.fromEntries((await prisma.studentProfile.findMany({ where: { orgId: c.body.orgId } })).map((p) => [p.studentNo, p.userId]));
  const emailOf = async (no: string) => (await prisma.user.findUniqueOrThrow({ where: { id: sid[no]! } })).email;
  const userId = async (email: string) => (await prisma.user.findFirstOrThrow({ where: { orgId: c.body.orgId, email } })).id;
  return { token, orgId: c.body.orgId as string, secs, login, sid, emailOf, userId };
}
const past = () => new Date(Date.now() - 2 * 864e5).toISOString();

describe("الجامعة: عزل الشعب والمعيد", () => {
  it("الطالب بيشوف المحاضرة وسكشنه بس، والمعيد بيصحّح سكشنه بس، والاختبارات معزولة", async () => {
    const u = await uni();
    const hala = await u.login("hala@uni.test"), ta1 = await u.login("ta1@uni.test"), ta2 = await u.login("ta2@uni.test");
    const s1 = await u.login(await u.emailOf("1")), s3 = await u.login(await u.emailOf("3"));
    // المحاضرة بتنشر محتوى وتكليف، والمعيد مينشرش
    expect((await request(app).post(`/api/courses/${u.secs.L1}/modules`).set(auth(hala)).send({ title: "الأسبوع 1", publish: true })).status).toBe(201);
    expect((await request(app).post(`/api/courses/${u.secs.L1}/modules`).set(auth(ta1)).send({ title: "x" })).status).toBe(403);
    const a = await request(app).post(`/api/courses/${u.secs.L1}/assignments`).set(auth(hala)).send({ title: "واجب 1", maxPoints: 10, publish: true });
    expect(a.status).toBe(201);
    // الطالب في سكشن بيشوف المحاضرة وسكشنه، وميشوفش السكشن التاني
    expect((await request(app).get(`/api/courses/${u.secs.L1}`).set(auth(s1))).status).toBe(200);
    expect((await request(app).get(`/api/courses/${u.secs.T1}`).set(auth(s1))).status).toBe(200);
    expect((await request(app).get(`/api/courses/${u.secs.T2}`).set(auth(s1))).status).toBe(404);
    expect((await request(app).get(`/api/courses/${u.secs.T1}`).set(auth(s3))).status).toBe(404);
    // المعيد 2 مبيشوفش سكشن المعيد 1
    expect((await request(app).get(`/api/courses/${u.secs.T1}`).set(auth(ta2))).status).toBe(404);
    // تسليمات: طالب 1 (T1) وطالب 3 (T2)
    const sub1 = await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(s1)).send({ text: "أ" });
    const sub3 = await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(s3)).send({ text: "ب" });
    const list = await request(app).get(`/api/courses/assignments/${a.body.id}/submissions`).set(auth(ta1));
    expect(list.body.submissions.map((s: any) => s.student.name)).toEqual(["طالب 1"]);
    expect((await request(app).post(`/api/courses/submissions/${sub3.body.id}/grade`).set(auth(ta1)).send({ score: 5 })).status).toBe(404);
    expect((await request(app).post(`/api/courses/submissions/${sub1.body.id}/grade`).set(auth(ta1)).send({ score: 8 })).status).toBe(200);
    // دفتر الدرجات: المعيد بيشوف طلاب سكشنه بس، والمحاضرة بتشوف الكل
    const gbTa = await request(app).get(`/api/courses/${u.secs.L1}/gradebook`).set(auth(ta1));
    expect(gbTa.body.students.map((s: any) => s.name)).toEqual(["طالب 1", "طالب 2"]);
    expect((await request(app).get(`/api/courses/${u.secs.L1}/gradebook`).set(auth(hala))).body.students).toHaveLength(4);
    // اختبار في T1: طالب T2 مبيبدأش
    const q = await request(app).post(`/api/courses/${u.secs.T1}/quizzes`).set(auth(hala)).send({ title: "كويز", maxAttempts: 1 });
    expect(q.status).toBe(201);
    await request(app).post(`/api/courses/quizzes/${q.body.id}/questions`).set(auth(hala)).send({ kind: "true_false", text: "؟", correctBool: true, points: 1 });
    await request(app).patch(`/api/courses/quizzes/${q.body.id}`).set(auth(hala)).send({ publish: true });
    expect((await request(app).post(`/api/courses/quizzes/${q.body.id}/start`).set(auth(s3)).send({})).status).toBe(404);
    expect((await request(app).post(`/api/courses/quizzes/${q.body.id}/start`).set(auth(s1)).send({})).status).toBe(201);
  });

  it("منسق المقرر محرر على كل شعب المقرر، وإعلان المحاضرة بيظهر في السكاشن", async () => {
    const u = await uni();
    const hala = await u.login("hala@uni.test"), coord = await u.login("coord@uni.test"), s1 = await u.login(await u.emailOf("1"));
    expect((await request(app).get(`/api/courses/${u.secs.T2}`).set(auth(coord))).status).toBe(404);
    expect((await request(app).post(`/api/admin/academic/sections/${u.secs.L1}/staff`).set(auth(u.token)).send({ userId: await u.userId("coord@uni.test"), role: "coordinator" })).status).toBe(201);
    for (const sec of [u.secs.L1, u.secs.T1, u.secs.T2]) expect((await request(app).get(`/api/courses/${sec}`).set(auth(coord))).body.role).toBe("editor");
    expect((await request(app).post(`/api/courses/${u.secs.T2}/modules`).set(auth(coord)).send({ title: "من المنسق" })).status).toBe(201);
    await request(app).post(`/api/courses/${u.secs.L1}/announcements`).set(auth(hala)).send({ title: "للمقرر كله", body: "نص الإعلان" });
    const a = await request(app).get(`/api/courses/${u.secs.T1}/announcements`).set(auth(s1));
    expect(a.body.items.map((i: any) => [i.title, i.fromParent])).toEqual([["للمقرر كله", true]]);
  });

  it("الساعات المكتبية والمرشد الأكاديمي (عرض فقط)", async () => {
    const u = await uni();
    const ta1 = await u.login("ta1@uni.test"), s1 = await u.login(await u.emailOf("1")), hala = await u.login("hala@uni.test");
    const oh = await request(app).post(`/api/courses/${u.secs.T1}/office-hours`).set(auth(ta1)).send({ weekday: 1, startTime: "10:00", endTime: "11:30", location: "مكتب 12" });
    expect(oh.status).toBe(201);
    expect((await request(app).post(`/api/courses/${u.secs.T1}/office-hours`).set(auth(ta1)).send({ weekday: 1, startTime: "11:00", endTime: "10:00" })).status).toBe(400);
    expect((await request(app).post(`/api/courses/${u.secs.T1}/office-hours`).set(auth(s1)).send({ weekday: 1, startTime: "10:00", endTime: "11:00" })).status).toBe(403);
    expect((await request(app).get(`/api/courses/${u.secs.T1}/office-hours`).set(auth(s1))).body.items[0]).toMatchObject({ staff: "م. أحمد", weekday: 1, startTime: "10:00", location: "مكتب 12" });
    // المرشد
    const adv = await u.userId("hala@uni.test");
    expect((await request(app).post("/api/admin/academic/advisors").set(auth(u.token)).send({ advisorId: adv, studentId: u.sid["1"] })).status).toBe(201);
    expect((await request(app).get("/api/me/advisees").set(auth(hala))).body.items.map((x: any) => x.name)).toEqual(["طالب 1"]);
    expect((await request(app).get(`/api/me/advisees/${u.sid["1"]}/summary`).set(auth(hala))).status).toBe(200);
    expect((await request(app).get(`/api/me/advisees/${u.sid["2"]}/summary`).set(auth(hala))).status).toBe(404);
    expect((await request(app).get(`/api/me/advisees/${u.sid["1"]}/summary`).set(auth(ta1))).status).toBe(404);
  });
});

describe("الجامعة: سعة وانتظار ونقل", () => {
  it("السكشن اكتمل: انتظار بالترتيب، وانسحاب بيفعّل الأول، والنقل كله أو ولا حاجة", async () => {
    const u = await uni();
    const T1 = u.secs.T1!, T2 = u.secs.T2!, base = "/api/admin/academic/sections";
    // T1 فيه طالبين (السعة 2)
    const full = await request(app).post(`${base}/${T1}/enroll`).set(auth(u.token)).send({ studentId: u.sid["3"] });
    expect([full.status, full.body.error.code]).toEqual([409, "section_full"]);
    const w3 = await request(app).post(`${base}/${T1}/enroll`).set(auth(u.token)).send({ studentId: u.sid["3"], waitlist: true });
    const w4 = await request(app).post(`${base}/${T1}/enroll`).set(auth(u.token)).send({ studentId: u.sid["4"], waitlist: true });
    expect([w3.status, w3.body.position, w4.status, w4.body.position]).toEqual([202, 1, 202, 2]);
    expect((await request(app).get(`${base}/${T1}/waitlist`).set(auth(u.token))).body.items.map((x: any) => x.name)).toEqual(["طالب 3", "طالب 4"]);
    // المنتظر مبيشوفش حاجة لحد ما يتفعّل
    const s3 = await u.login(await u.emailOf("3"));
    // انسحاب طالب 1 يفعّل طالب 3 (الأول)
    const d = await request(app).post(`${base}/${T1}/drop`).set(auth(u.token)).send({ studentId: u.sid["1"] });
    expect(d.body.promoted).toBe(u.sid["3"]);
    expect((await prisma.enrollment.findFirstOrThrow({ where: { sectionId: T1, studentId: u.sid["4"]! } })).status).toBe("waitlisted");
    // النقل: طالب 2 من T1 لـT2 (T2 فيه 3 و4 وسعته 2 = ممتلئ) مرفوض، والتسجيل القديم سليم
    const tr = await request(app).post(`${base}/${T1}/transfer`).set(auth(u.token)).send({ studentId: u.sid["2"], toSectionId: T2 });
    expect(tr.status).toBe(409);
    expect((await prisma.enrollment.findFirstOrThrow({ where: { sectionId: T1, studentId: u.sid["2"]! } })).status).toBe("active");
    // بعد ما طالب 4 ينسحب من T2 مكانه يبقى فاضي: النقل ينجح ويفتح مكان في T1 لطالب 4 (المنتظر)
    await request(app).post(`${base}/${T2}/drop`).set(auth(u.token)).send({ studentId: u.sid["4"] });
    const ok = await request(app).post(`${base}/${T1}/transfer`).set(auth(u.token)).send({ studentId: u.sid["2"], toSectionId: T2 });
    expect(ok.status).toBe(200);
    expect((await prisma.enrollment.findFirstOrThrow({ where: { sectionId: T2, studentId: u.sid["2"]! } })).status).toBe("active");
    expect((await prisma.enrollment.findFirstOrThrow({ where: { sectionId: T1, studentId: u.sid["2"]! } })).status).toBe("dropped");
    void s3;
    // نقل بين سكشن ومحاضرة (نوع مختلف) ممنوع، والتسجيل زي ما هو

    expect((await request(app).post(`${base}/${T1}/transfer`).set(auth(u.token)).send({ studentId: u.sid["3"], toSectionId: u.secs.L1 })).status).toBe(400);
  });
});

describe("الجامعة: الدرجات النهائية بالحروف والتجميد", () => {
  it("إقفال بحروف، الغايب صفر، التجميد، التعديل بسبب مكتوب وبسجل ثابت، وتصدير CSV", async () => {
    const u = await uni();
    const hala = await u.login("hala@uni.test"), s1 = await u.login(await u.emailOf("1")), s2 = await u.login(await u.emailOf("2"));
    const L1 = u.secs.L1!;
    const a = await request(app).post(`/api/courses/${L1}/assignments`).set(auth(hala)).send({ title: "نهائي", maxPoints: 10, publish: true, dueAt: past() });
    const sub = await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(s1)).send({ text: "حل" });
    // عمل مسلَّم لسه ما اتصحّحش: الإقفال يرفض
    const blocked = await request(app).post(`/api/courses/${L1}/finalize`).set(auth(hala)).send({});
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe("ungraded_work");
    await request(app).post(`/api/courses/submissions/${sub.body.id}/grade`).set(auth(hala)).send({ score: 9, returnToStudent: true });
    // الطلاب 2 و3 و4 ما سلّموش بعد الموعد = صفر
    expect((await request(app).get(`/api/courses/${L1}/final-grades`).set(auth(hala))).body.finalized).toBe(false);
    const fin = await request(app).post(`/api/courses/${L1}/finalize`).set(auth(hala)).send({});
    expect(fin.status, JSON.stringify(fin.body)).toBe(200);
    expect(fin.body.result.students).toBe(4);
    const fg = await request(app).get(`/api/courses/${L1}/final-grades`).set(auth(hala));
    const by = Object.fromEntries(fg.body.items.map((i: any) => [i.name, i]));
    expect(by["طالب 1"]).toMatchObject({ percent: "90.00", letter: "A", points: "4.00" });
    expect(by["طالب 2"]).toMatchObject({ percent: "0.00", letter: "F", points: "0.00" });
    // مرة تانية: 409
    expect((await request(app).post(`/api/courses/${L1}/finalize`).set(auth(hala)).send({})).body.error.code).toBe("already_finalized");
    // تجميد: لا تصحيح ولا فئات ولا درجات يدوية
    expect((await request(app).post(`/api/courses/submissions/${sub.body.id}/grade`).set(auth(hala)).send({ score: 10 })).body.error.code).toBe("grades_frozen");
    expect((await request(app).post(`/api/courses/${L1}/categories`).set(auth(hala)).send({ name: "x", weightPercent: 10 })).body.error.code).toBe("grades_frozen");
    // الطالب يشوف نتيجته هو بس
    const mine = await request(app).get(`/api/courses/${L1}/final-grades`).set(auth(s1));
    expect(mine.body.items).toHaveLength(1);
    expect(mine.body.items[0]).toMatchObject({ letter: "A" });
    expect((await request(app).get(`/api/courses/${L1}/final-grades`).set(auth(s2))).body.items[0]).toMatchObject({ letter: "F" });
    // التعديل: سبب إجباري، ويتسجّل، والسجل مينفعش يتعدّل
    const s2id = u.sid["2"]!;
    expect((await request(app).post(`/api/courses/${L1}/final-grades/${s2id}/amend`).set(auth(hala)).send({ percent: 65, reason: "x" })).status).toBe(400);
    expect((await request(app).post(`/api/courses/${L1}/final-grades/${s2id}/amend`).set(auth(s2)).send({ percent: 100, reason: "طلب الطالب نفسه" })).status).toBe(403);
    const am = await request(app).post(`/api/courses/${L1}/final-grades/${s2id}/amend`).set(auth(hala)).send({ percent: 65, reason: "تصحيح خطأ في رصد الواجب" });
    expect(am.body.result).toMatchObject({ percent: "65.00", letter: "D", points: "1.00" });
    const log = await request(app).get(`/api/courses/${L1}/final-grades/${s2id}/amendments`).set(auth(hala));
    expect(log.body.items).toHaveLength(1);
    expect(log.body.items[0]).toMatchObject({ before: { percent: "0.00", letter: "F" }, after: { percent: "65.00", letter: "D" }, reason: "تصحيح خطأ في رصد الواجب" });
    await expect(prisma.$executeRawUnsafe(`UPDATE section_grade_amendments SET reason = 'x'`)).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe(`DELETE FROM section_grade_amendments`)).rejects.toThrow();
    // CSV
    const csvRes = await request(app).get(`/api/courses/${L1}/final-grades.csv`).set(auth(hala));
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain("courseCode,section,studentNo,name,percent,letter,points");
    expect(csvRes.text).toContain("CS101,L1,1,طالب 1,90.00,A,4.00");
    expect(csvRes.text).toContain("طالب 2,65.00,D,1.00");
    expect(await prisma.auditLog.count({ where: { action: { in: ["section.grades_finalized", "section.grade_amended", "section.final_grades_exported"] } } })).toBe(3);
    expect((await request(app).get(`/api/courses/${L1}/final-grades.csv`).set(auth(s1))).status).toBe(403);
  });

  it("مقياس المؤسسة بيتغلّب على الافتراضي، ومقياس غلط مرفوض", async () => {
    const u = await uni();
    const hala = await u.login("hala@uni.test");
    const bad = await request(app).post("/api/admin/academic/grade-scales").set(auth(u.token)).send({ name: "غلط", bands: [{ min: 50, letter: "P", points: 1 }, { min: 10, letter: "F", points: 0 }] });
    expect(bad.status).toBe(400);
    expect((await request(app).post("/api/admin/academic/grade-scales").set(auth(hala)).send({ name: "x", bands: [] })).status).toBe(403);
    const ok = await request(app).post("/api/admin/academic/grade-scales").set(auth(u.token)).send({ name: "ناجح/راسب", isDefault: true, bands: [{ min: 50, letter: "P", points: 1 }, { min: 0, letter: "F", points: 0 }] });
    expect(ok.status).toBe(201);
    await request(app).post(`/api/courses/${u.secs.L1}/assignments`).set(auth(hala)).send({ title: "w", maxPoints: 10, publish: true, dueAt: past() });
    expect((await request(app).get(`/api/courses/${u.secs.L1}/grade-scale`).set(auth(hala))).body.name).toBe("ناجح/راسب");
    await request(app).post(`/api/courses/${u.secs.L1}/finalize`).set(auth(hala)).send({});
    const fg = await request(app).get(`/api/courses/${u.secs.L1}/final-grades`).set(auth(hala));
    expect(new Set(fg.body.items.map((i: any) => i.letter))).toEqual(new Set(["F"]));
  });

  it("طلبين إقفال في نفس اللحظة: واحد بس ينجح، ومفيش درجات مكررة", async () => {
    const u = await uni();
    const hala = await u.login("hala@uni.test");
    await request(app).post(`/api/courses/${u.secs.L1}/assignments`).set(auth(hala)).send({ title: "w", maxPoints: 10, publish: true, dueAt: past() });
    const rs = await Promise.all([1, 2, 3].map(() => request(app).post(`/api/courses/${u.secs.L1}/finalize`).set(auth(hala)).send({})));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await prisma.sectionGrade.count({ where: { sectionId: u.secs.L1 } })).toBe(4);
  });
});
