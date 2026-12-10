import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth, ownerToken, STRONG } from "./helpers";
import { csv, importFile } from "./people-helpers";

async function universityFixture() {
  const ot = await ownerToken();
  const c = await request(app).post("/api/owner/panel/orgs").set(auth(ot)).send({ name: "جامعة النيل", institutionType: "university", adminEmail: "admin@uni.test", adminName: "مدير الجامعة" });
  const first = await request(app).post("/api/auth/login").send({ orgId: c.body.code, email: "admin@uni.test", password: c.body.initialPassword });
  const ch = await request(app).post("/api/auth/change-password").set(auth(first.body.accessToken)).send({ current: c.body.initialPassword, next: STRONG });
  const token = ch.body.accessToken as string;
  const y = await request(app).post("/api/admin/academic/years").set(auth(token)).send({ name: "2026/2027", startsOn: "2026-09-01", endsOn: "2027-06-30", isCurrent: true });
  await request(app).post("/api/admin/academic/terms").set(auth(token)).send({ yearId: y.body.id, name: "الخريف", startsOn: "2026-09-15", endsOn: "2027-01-20" });
  const f = await request(app).post("/api/admin/academic/units").set(auth(token)).send({ schoolId: c.body.schoolId, kind: "faculty", name: "كلية الهندسة" });
  await request(app).post("/api/admin/academic/units").set(auth(token)).send({ schoolId: c.body.schoolId, kind: "department", name: "الحاسبات", parentId: f.body.id });
  return { token, code: c.body.code as string, orgId: c.body.orgId as string };
}
const login = async (code: string, email: string, pw: string) => {
  const f = await request(app).post("/api/auth/login").send({ orgId: code, email, password: pw });
  return (await request(app).post("/api/auth/change-password").set(auth(f.body.accessToken)).send({ current: pw, next: STRONG })).body.accessToken as string;
};

describe("الجامعة: شعبة لكل مقرر، محاضرة وسكشن ومعيد", () => {
  it("مقرر بمحاضرة وسكشنين، كل واحد بمحاضره ومعيده، والطلاب بيتسجلوا في أكتر من شعبة", async () => {
    const u = await universityFixture();
    const tr = await importFile(u.token, "teachers", csv([["name", "email"], ["د. هالة", "hala@uni.test"], ["م. أحمد", "ta1@uni.test"], ["م. سارة", "ta2@uni.test"]]));
    // السكشنات قبل المحاضرة في الملف عمدًا: لازم المحرك يرتّب الأب الأول
    const sec = await importFile(u.token, "sections", csv([
      ["courseCode", "courseName", "term", "sectionName", "kind", "parentSection", "creditHours", "capacity", "staff"],
      ["CS101", "مقدمة البرمجة", "الخريف", "T1", "tutorial", "L1", "3", "2", "ta1@uni.test"],
      ["CS101", "", "الخريف", "T2", "tutorial", "L1", "", "2", "ta2@uni.test"],
      ["CS101", "", "الخريف", "L1", "lecture", "", "", "4", "hala@uni.test"],
    ]));
    expect(sec.status, JSON.stringify(sec.body).slice(0, 400)).toBe(201);
    const all = await prisma.section.findMany({ where: { orgId: u.orgId }, include: { parent: true, staff: true } });
    expect(all).toHaveLength(3);
    const t1 = all.find((s) => s.name === "T1")!;
    expect(t1.parent?.name).toBe("L1");
    expect(t1.staff[0]?.role).toBe("ta");
    expect(all.find((s) => s.name === "L1")!.staff[0]?.role).toBe("lecturer");
    expect((await prisma.course.findFirst({ where: { orgId: u.orgId } }))?.creditHours).toBe(3);

    // الجامعة: ولي الأمر اختياري
    const header = ["studentNo", "name", "unit"];
    const sr = await importFile(u.token, "students", csv([header, ["2026001", "طالب أول", "الحاسبات"], ["2026002", "طالب ثان", "الحاسبات"], ["2026003", "طالب ثالث", "الحاسبات"]]), "mode=commit");
    expect(sr.status, JSON.stringify(sr.body).slice(0, 300)).toBe(201);
    expect(sr.body.created).toMatchObject({ students: 3, guardians: 0 });

    // الأول في المحاضرة + T1، التاني في المحاضرة + T2، التالت في المحاضرة بس. T1 سعتها 2: تالت تسجيل يتفحص
    const en = await importFile(u.token, "enrollments", csv([["studentNo", "courseCode", "term", "sectionName"],
      ["2026001", "CS101", "الخريف", "L1"], ["2026002", "CS101", "الخريف", "L1"], ["2026003", "CS101", "الخريف", "L1"],
      ["2026001", "CS101", "الخريف", "T1"], ["2026002", "CS101", "الخريف", "T2"]]));
    expect(en.status).toBe(201);
    // تسجيل الطالب التالت في T1 وT2 لسه داخل السعة (2 لكل سكشن)
    const over = await importFile(u.token, "enrollments", csv([["studentNo", "courseCode", "term", "sectionName"], ["2026003", "CS101", "الخريف", "T1"], ["2026003", "CS101", "الخريف", "T2"]]), "mode=preview");
    expect(over.body.valid).toBe(true);

    // الرؤية: المحاضرة بتشوف الثلاثة، كل معيد بيشوف سكشنه بس
    const lect = await login(u.code, "hala@uni.test", tr.body.credentials.find((c: any) => c.email === "hala@uni.test").password);
    const ta1 = await login(u.code, "ta1@uni.test", tr.body.credentials.find((c: any) => c.email === "ta1@uni.test").password);
    const ta2 = await login(u.code, "ta2@uni.test", tr.body.credentials.find((c: any) => c.email === "ta2@uni.test").password);
    const nos = async (t: string) => (await request(app).get("/api/admin/people/students").set(auth(t))).body.items.map((r: any) => r.studentNo).sort();
    expect(await nos(lect)).toEqual(["2026001", "2026002", "2026003"]);
    expect(await nos(ta1)).toEqual(["2026001"]);
    expect(await nos(ta2)).toEqual(["2026002"]);
    // المعيد مبيشوفش غير شعبته (والمحاضرة الأم مش بتتعرض له)
    const names = async (t: string) => (await request(app).get("/api/admin/academic/sections").set(auth(t))).body.items.map((s: any) => s.name).sort();
    expect(await names(ta1)).toEqual(["T1"]);
    expect(await names(lect)).toEqual(["L1", "T1", "T2"]);
    // ولا يفتح طالب من سكشن زميله
    const s2 = (await prisma.studentProfile.findFirst({ where: { orgId: u.orgId, studentNo: "2026002" } }))!.userId;
    expect((await request(app).get(`/api/admin/people/students/${s2}`).set(auth(ta1))).status).toBe(404);
  });

  it("سعة السكشن: التسجيل الزايد في ملف الاستيراد مرفوض برقم الصف", async () => {
    const u = await universityFixture();
    await importFile(u.token, "teachers", csv([["name", "email"], ["م. أحمد", "ta1@uni.test"]]));
    await importFile(u.token, "sections", csv([["courseCode", "courseName", "term", "sectionName", "kind", "capacity", "staff"], ["CS1", "برمجة", "الخريف", "A", "class", "2", "ta1@uni.test"]]));
    await importFile(u.token, "students", csv([["studentNo", "name", "unit"], ["1", "طالب أول", "الحاسبات"], ["2", "طالب ثان", "الحاسبات"], ["3", "طالب ثالث", "الحاسبات"]]));
    const r = await importFile(u.token, "enrollments", csv([["studentNo", "courseCode", "term", "sectionName"], ["1", "CS1", "الخريف", "A"], ["2", "CS1", "الخريف", "A"], ["3", "CS1", "الخريف", "A"]]), "mode=preview");
    expect(r.body.valid).toBe(false);
    expect(r.body.errors).toEqual([expect.objectContaining({ row: 4, field: "sectionName" })]);
  });

  it("سكشن من غير شعبة أم، أو أم من مقرر تاني، أو معيد مجهول: أخطاء برقم الصف", async () => {
    const u = await universityFixture();
    const r = await importFile(u.token, "sections", csv([["courseCode", "courseName", "term", "sectionName", "kind", "parentSection", "staff"],
      ["CS1", "برمجة", "الخريف", "T1", "tutorial", "", ""],
      ["CS1", "", "الخريف", "T2", "tutorial", "L9", ""],
      ["CS1", "", "الخريف", "L1", "lecture", "", "ghost@uni.test"],
      ["CS1", "", "الربيع", "L2", "lecture", "", ""],
      ["CS1", "", "الخريف", "L1", "lecture", "", ""]]), "mode=preview");
    const by = r.body.errors.map((e: any) => `${e.row}:${e.field}`);
    expect(by).toEqual(expect.arrayContaining(["2:parentSection", "3:parentSection", "4:staff", "5:term", "6:sectionName"]));
  });
});
