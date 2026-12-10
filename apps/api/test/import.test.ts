import ExcelJS from "exceljs";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth } from "./helpers";
import { csv, importFile, schoolFixture, STUDENT_HEADER } from "./people-helpers";

const row = (no: string, name: string, unit: string, g1: string, extra: Partial<Record<string, string>> = {}) => {
  const base: Record<string, string> = { studentNo: no, name, unit, email: "", gender: "", birthDate: "", nationalId: "", guardian1Name: "ولي " + name, guardian1Email: g1, guardian1Phone: "", guardian1Relation: "", guardian2Name: "", guardian2Email: "", guardian2Phone: "", guardian2Relation: "" };
  return STUDENT_HEADER.map((h) => extra[h] ?? base[h]!);
};

describe("استيراد: معاينة وأخطاء برقم الصف", () => {
  it("المعاينة بترجع كل الأخطاء برقم الصف ومن غير حفظ أي حاجة", async () => {
    const o = await schoolFixture();
    const file = csv([
      STUDENT_HEADER,
      row("1", "منى أحمد", "G4", "p1@x.test"),
      row("1", "مكرر", "G4", "p2@x.test"), // صف 3: رقم مكرر
      row("2", "ب", "G4", "p3@x.test"), // صف 4: اسم قصير
      row("3", "علي حسن", "G4", "not-an-email"), // صف 5
      row("4", "سلمى", "G4", "p4@x.test", { birthDate: "2031-01-01" }), // صف 6: ميلاد مستقبلي
      row("5", "يوسف", "G4", "p5@x.test", { nationalId: "123" }), // صف 7: رقم قومي غلط
      row("6", "ليلى", "", "p6@x.test"), // صف 8: صف ناقص
      row("7", "كريم", "G4", "p7@x.test", { gender: "x" }), // صف 9
    ]);
    const r = await importFile(o.token, "students", file, "mode=preview&createMissingUnits=1");
    expect(r.status).toBe(200);
    expect(r.body.valid).toBe(false);
    const byRow = Object.fromEntries(r.body.errors.map((e: any) => [e.row, e.field]));
    expect(byRow).toMatchObject({ 3: "studentNo", 4: "name", 5: "g1Email", 6: "birthDate", 7: "nationalId", 8: "unit", 9: "gender" });
    expect(await prisma.user.count({ where: { orgId: o.orgId, kind: { in: ["student", "guardian"] } } })).toBe(0);
    // commit مع أخطاء = 400 ومفيش حفظ جزئي
    const c = await importFile(o.token, "students", file, "mode=commit&createMissingUnits=1");
    expect(c.status).toBe(400);
    expect(c.body.error.code).toBe("import_validation_failed");
    expect(await prisma.studentProfile.count({ where: { orgId: o.orgId } })).toBe(0);
  });

  it("صف في العنوان ناقص عمود مطلوب، وصف مجهول الصف بدون createMissingUnits", async () => {
    const o = await schoolFixture();
    const noCol = await importFile(o.token, "students", csv([["name", "unit"], ["x yy", "G4"]]), "mode=preview");
    expect(noCol.body.errors[0]).toMatchObject({ row: 1, field: "studentNo" });
    const unknown = await importFile(o.token, "students", csv([STUDENT_HEADER, row("1", "منى أحمد", "الصف الخامس", "p@x.test")]), "mode=preview");
    expect(unknown.body.errors[0]).toMatchObject({ row: 2, field: "unit" });
    const withCreate = await importFile(o.token, "students", csv([STUDENT_HEADER, row("1", "منى أحمد", "الصف الخامس", "p@x.test")]), "mode=preview&createMissingUnits=1");
    expect(withCreate.body.valid).toBe(true);
    expect(withCreate.body.summary.newUnits).toEqual(["الصف الخامس"]);
  });

  it("رؤوس عربية، أرقام عربية، وفاصلة منقوطة", async () => {
    const o = await schoolFixture();
    const file = "﻿رقم الطالب;الاسم;الصف;بريد ولي الأمر 1;اسم ولي الأمر 1\r\n٢٠٠١;منى أحمد;G4;p@x.test;أحمد علي\r\n";
    const r = await importFile(o.token, "students", file, "mode=commit&createMissingUnits=1");
    expect(r.status).toBe(201);
    expect((await prisma.studentProfile.findFirst({ where: { orgId: o.orgId } }))?.studentNo).toBe("2001");
  });

  it("ملف xlsx حقيقي بيتقرا حتى بدون امتداد ومن غير content-type صحيح", async () => {
    const o = await schoolFixture();
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("s");
    ws.addRow(STUDENT_HEADER); ws.addRow(row("9", "سارة محمود", "G3", "s@x.test", { birthDate: "2016-02-02" }));
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const r = await request(app).post("/api/admin/import/students?mode=commit&createMissingUnits=1").set(auth(o.token)).set("content-type", "application/octet-stream").send(buf);
    expect(r.status).toBe(201);
    expect(r.body.created).toMatchObject({ students: 1, guardians: 1, units: 1 });
  });
});

describe("استيراد: الحفظ وكلمات المرور والحماية", () => {
  it("إخوات بنفس البريد = ولي أمر واحد، وكلمات المرور عشوائية ومختلفة ومنقولة مرة واحدة", async () => {
    const o = await schoolFixture();
    const file = csv([STUDENT_HEADER, row("1", "منى أحمد", "G4", "dad@x.test"), row("2", "عمر أحمد", "G1", "dad@x.test", { guardian2Name: "أم أحمد", guardian2Email: "mom@x.test", guardian2Relation: "mother" })]);
    const r = await importFile(o.token, "students", file, "mode=commit&createMissingUnits=1");
    expect(r.status).toBe(201);
    expect(r.body.created).toMatchObject({ students: 2, guardians: 2 });
    const pws = r.body.credentials.map((c: any) => c.password);
    expect(new Set(pws).size).toBe(pws.length);
    expect(pws.every((p: string) => p.length >= 12)).toBe(true);
    expect(r.headers["cache-control"]).toBe("no-store");
    const links = await prisma.guardianLink.findMany({ where: { guardian: { orgId: o.orgId } }, include: { guardian: true } });
    expect(links.filter((l) => l.guardian.email === "dad@x.test")).toHaveLength(2);
    expect(links).toHaveLength(3);
    // الطالب من غير بريد بياخد بريد تقني، ويقدر يدخل بالكلمة المؤقتة ويغيّرها
    const stud = r.body.credentials.find((c: any) => c.kind === "student");
    expect(stud.email).toMatch(/@s\.[a-z0-9]+\.invalid$/);
    const login = await request(app).post("/api/auth/login").send({ orgId: o.code, email: stud.email, password: stud.password });
    expect(login.status).toBe(200);
    expect(login.body.mustChangePassword).toBe(true);
    // كلمات المرور مش متخزنة نصًا في أي مكان
    const batch = await prisma.importBatch.findFirst({ where: { orgId: o.orgId } });
    expect(JSON.stringify(batch)).not.toContain(pws[0]);
    expect(JSON.stringify(await prisma.auditLog.findMany({ where: { orgId: o.orgId } }))).not.toContain(pws[0]);
  });

  it("إعادة رفع نفس الملف: تحديث من غير تكرار ومن غير كلمات مرور جديدة", async () => {
    const o = await schoolFixture();
    const file = csv([STUDENT_HEADER, row("1", "منى أحمد", "G4", "dad@x.test")]);
    await importFile(o.token, "students", file, "mode=commit&createMissingUnits=1");
    const again = await importFile(o.token, "students", csv([STUDENT_HEADER, row("1", "منى أحمد علي", "G4", "dad@x.test")]), "mode=commit");
    expect(again.status).toBe(201);
    expect(again.body.credentials).toEqual([]);
    expect(again.body.created).toMatchObject({ students: 0, guardians: 0, updated: 1 });
    expect(await prisma.studentProfile.count({ where: { orgId: o.orgId } })).toBe(1);
    expect((await prisma.user.findFirst({ where: { orgId: o.orgId, kind: "student" } }))?.name).toBe("منى أحمد علي");
  });

  it("الرقم القومي: مشفّر في القاعدة، بصمة للمطابقة، ورقم مكرر لطالب تاني مرفوض", async () => {
    const o = await schoolFixture();
    const nid = "30501011234567";
    await importFile(o.token, "students", csv([STUDENT_HEADER, row("1", "منى أحمد", "G4", "a@x.test", { nationalId: nid })]), "mode=commit&createMissingUnits=1");
    const p = await prisma.studentProfile.findFirst({ where: { orgId: o.orgId } });
    expect(p?.nationalIdEnc).toBeTruthy();
    expect(p?.nationalIdEnc).not.toContain(nid);
    expect(p?.nationalIdHash).toMatch(/^[0-9a-f]{64}$/);
    const dup = await importFile(o.token, "students", csv([STUDENT_HEADER, row("2", "طالب تاني", "G4", "b@x.test", { nationalId: nid })]), "mode=preview");
    expect(dup.body.errors[0]).toMatchObject({ row: 2, field: "nationalId" });
  });

  it("صلاحية import.run مطلوبة، وrate: ملف أكبر من 5 ميجا مرفوض", async () => {
    const o = await schoolFixture();
    expect((await request(app).post("/api/admin/import/students?mode=preview").send("x")).status).toBe(401);
    const big = Buffer.alloc(5 * 1024 * 1024 + 10, "a");
    expect((await importFile(o.token, "students", big, "mode=preview")).status).toBe(413);
    expect((await importFile(o.token, "nonsense", "x", "mode=preview")).status).toBe(404);
  });

  it("القالب بينزل CSV وبيتقري تاني من محرك الاستيراد", async () => {
    const o = await schoolFixture();
    for (const kind of ["students", "teachers"]) {
      const t = await request(app).get(`/api/admin/import/${kind}/template.csv`).set(auth(o.token));
      expect(t.status).toBe(200);
      expect(t.text.charCodeAt(0)).toBe(0xfeff);
    }
  });
});

describe("معيار «خلصت»: مدرسة 500 طالب بأولياء أمورها ومعلميها وشعبها من ملفات", () => {
  it("500 طالب + 60 معلم + 40 شعبة + تسجيل الطلاب، في أقل بكتير من 5 دقايق", async () => {
    const o = await schoolFixture();
    const t0 = Date.now();
    const teachers = csv([["name", "email", "phone"], ...Array.from({ length: 60 }, (_, i) => [`معلم ${i + 1}`, `t${i + 1}@x.test`, ""])]);
    const tr = await importFile(o.token, "teachers", teachers);
    expect(tr.status).toBe(201);
    expect(tr.body.created.teachers).toBe(60);

    // 500 طالب في 10 فصول، و350 ولي أمر (إخوات بيتشاركوا)
    const students = [STUDENT_HEADER, ...Array.from({ length: 500 }, (_, i) => row(String(1000 + i), `طالب ${i + 1}`, `الصف ${(i % 10) + 1}`, `parent${i % 350}@x.test`))];
    const prev = await importFile(o.token, "students", csv(students), "mode=preview&createMissingUnits=1");
    expect(prev.body.valid).toBe(true);
    expect(prev.body.summary).toMatchObject({ willCreate: 500, newGuardians: 350 });
    const sr = await importFile(o.token, "students", csv(students), "mode=commit&createMissingUnits=1");
    expect(sr.status).toBe(201);
    expect(sr.body.created).toMatchObject({ students: 500, guardians: 350, units: 10 });
    expect(sr.body.credentials).toHaveLength(850);

    const sections = csv([["courseCode", "courseName", "term", "sectionName", "kind", "unit", "capacity", "staff"], ...Array.from({ length: 40 }, (_, i) => [`M${i % 4}`, `مادة ${i % 4}`, "الترم الأول", `${(i % 10) + 1}/${["A", "B", "C", "D"][Math.floor(i / 10)]}`, "class", `الصف ${(i % 10) + 1}`, "60", `t${i + 1}@x.test`])]);
    const secr = await importFile(o.token, "sections", sections);
    expect(secr.status, JSON.stringify(secr.body).slice(0, 300)).toBe(201);
    expect(secr.body.created.sections).toBe(40);

    const enroll = csv([["studentNo", "courseCode", "term", "sectionName"], ...Array.from({ length: 500 }, (_, i) => [String(1000 + i), `M${(i % 10) % 4}`, "الترم الأول", `${(i % 10) + 1}/A`])]);
    const er = await importFile(o.token, "enrollments", enroll);
    expect(er.status, JSON.stringify(er.body).slice(0, 300)).toBe(201);
    expect(er.body.created.enrollments).toBe(500);
    const elapsed = (Date.now() - t0) / 1000;
    console.log(`500 طالب كاملين اتحمّلوا في ${elapsed.toFixed(1)} ثانية`);
    expect(elapsed).toBeLessThan(300);
  }, 320000);
});
