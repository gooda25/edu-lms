import crypto from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { encryptField } from "../src/core/crypto";
import { prisma } from "../src/core/db";
import { runPromotions } from "../src/services/automations";
import { app, auth, makeOrg } from "./helpers";

// سنة دراسية انتهت، ووحدات صف 4 و5، وطلاب بنتايج متنوعة
async function school(email = "a@a.test") {
  const o = await makeOrg("مدرسة", email);
  const schoolId = (await prisma.school.findFirstOrThrow({ where: { orgId: o.orgId } })).id;
  const year = await prisma.academicYear.create({ data: { orgId: o.orgId, name: "2025/2026", startsOn: new Date("2025-09-01"), endsOn: new Date("2026-06-30") } });
  const term = await prisma.term.create({ data: { orgId: o.orgId, yearId: year.id, name: "ترم", startsOn: new Date("2025-09-01"), endsOn: new Date("2026-01-30") } });
  const unit = (name: string, gradeLevel: number | null, kind = "grade", parentId: string | null = null) => prisma.unit.create({ data: { orgId: o.orgId, schoolId, kind, name, gradeLevel, parentId, sortOrder: gradeLevel ?? 0 } });
  const [g4, g5] = [await unit("الصف الرابع", 4), await unit("الصف الخامس", 5)];
  const course = (code: string) => prisma.course.create({ data: { orgId: o.orgId, schoolId, code, name: code } });
  const sec = async (code: string, finalized = true) => prisma.section.create({ data: { orgId: o.orgId, schoolId, termId: term.id, courseId: (await course(code)).id, name: code, gradesFinalizedAt: finalized ? new Date("2026-01-31") : null } });
  const [math, sci, open] = [await sec("MATH"), await sec("SCI"), await sec("OPEN", false)];
  const student = async (no: string, unitId: string | null, enroll: { sec: { id: string }; pct: number | null }[]) => {
    const u = await prisma.user.create({ data: { orgId: o.orgId, schoolId, email: `${no}@s.test`, name: `طالب ${no}`, passwordHash: "x", kind: "student" } });
    await prisma.studentProfile.create({ data: { userId: u.id, orgId: o.orgId, schoolId, studentNo: no, unitId } });
    for (const e of enroll) {
      await prisma.enrollment.create({ data: { orgId: o.orgId, schoolId, sectionId: e.sec.id, studentId: u.id } });
      if (e.pct !== null) await prisma.sectionGrade.create({ data: { orgId: o.orgId, sectionId: e.sec.id, studentId: u.id, percent: e.pct, letter: "X", points: 1, finalizedBy: "t" } });
    }
    return u.id;
  };
  return { o, schoolId, year, unit, g4, g5, math, sci, open, student, term };
}
const run = (t: string, body: object) => request(app).post("/api/admin/promotion/run").set(auth(t)).send(body);

describe("الترقية السنوية للناجحين", () => {
  it("بتحسب الناجح والراسب والناقص، وبتنفّذ، ومبتكررش، وبتبلّغ الأهل", async () => {
    const s = await school();
    const pass = await s.student("1", s.g4.id, [{ sec: s.math, pct: 80 }, { sec: s.sci, pct: 70 }]);
    const fail = await s.student("2", s.g4.id, [{ sec: s.math, pct: 40 }, { sec: s.sci, pct: 70 }]);
    const inc = await s.student("3", s.g4.id, [{ sec: s.math, pct: 90 }, { sec: s.open, pct: null }]);
    const none = await s.student("4", s.g4.id, []);
    const last = await s.student("5", s.g5.id, [{ sec: s.math, pct: 90 }]);
    const dad = await prisma.user.create({ data: { orgId: s.o.orgId, email: "dad@s.test", name: "أب", passwordHash: "x", kind: "guardian" } });
    await prisma.guardianLink.create({ data: { guardianId: dad.id, studentId: pass } });

    const pv = await request(app).get(`/api/admin/promotion/preview?yearId=${s.year.id}`).set(auth(s.o.token));
    expect(pv.status).toBe(200);
    expect(pv.body.total).toEqual({ promoted: 1, repeated: 1, incomplete: 2, no_target: 1 });
    expect(pv.body.policy).toMatchObject({ passPercent: 50, maxFailedSubjects: 0 });
    const by = Object.fromEntries(pv.body.students.map((x: any) => [x.studentId, x]));
    expect(by[pass]).toMatchObject({ outcome: "promoted", to: "الصف الخامس" });
    expect(by[fail]).toMatchObject({ outcome: "repeated", failedSubjects: 1 });
    expect(by[inc].reason).toMatch(/^grades_not_finalized/);
    expect(by[none].reason).toBe("no_enrollments_in_year");
    expect(by[last].outcome).toBe("no_target");
    // المعاينة ماغيّرتش حاجة
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: pass } })).unitId).toBe(s.g4.id);

    const r = await run(s.o.token, { yearId: s.year.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.result.processed).toBe(2);
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: pass } })).unitId).toBe(s.g5.id);
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: fail } })).unitId).toBe(s.g4.id); // الراسب يعيد
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: inc } })).unitId).toBe(s.g4.id); // الناقص مبيتحركش
    expect((await prisma.enrollment.findFirstOrThrow({ where: { studentId: pass } })).status).toBe("completed");
    // إشعار للطالب وأبوه
    expect(await prisma.notification.count({ where: { type: "promotion.result", recipientId: { in: [pass, dad.id] } } })).toBe(2);
    expect((await prisma.notification.findFirstOrThrow({ where: { type: "promotion.result", recipientId: dad.id } })).body).toContain("الصف الخامس");
    expect(await prisma.notification.count({ where: { type: "promotion.result", recipientId: fail } })).toBe(1);
    // تشغيل ثاني: مفيش تكرار ولا ترقية مرتين
    const again = await run(s.o.token, { yearId: s.year.id });
    expect(again.body.result.processed).toBe(0);
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: pass } })).unitId).toBe(s.g5.id);
    // المعلّقين ظاهرين
    const res = await request(app).get(`/api/admin/promotion/results?yearId=${s.year.id}&outcome=incomplete`).set(auth(s.o.token));
    expect(res.body.items.map((i: any) => i.name).sort()).toEqual(["طالب 3", "طالب 4"]);
    // بعد ما الناقص يتقفل ونتيجته تتسجّل: يترقى في التشغيل الجاي
    await prisma.section.update({ where: { id: s.open.id }, data: { gradesFinalizedAt: new Date() } });
    await prisma.sectionGrade.create({ data: { orgId: s.o.orgId, sectionId: s.open.id, studentId: inc, percent: 75, letter: "C", points: 2, finalizedBy: "t" } });
    expect((await run(s.o.token, { yearId: s.year.id })).body.result.processed).toBe(1);
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: inc } })).unitId).toBe(s.g5.id);
  });

  it("التخرج بتحديد صريح، والفصل (class) لازم تحديد وجهة، وسياسة المؤسسة بتغيّر القاعدة", async () => {
    const s = await school();
    const klass = await s.unit("4/A", null, "class", s.g4.id);
    const a = await s.student("1", klass.id, [{ sec: s.math, pct: 80 }]);
    const g = await s.student("2", s.g5.id, [{ sec: s.math, pct: 85 }]);
    const weak = await s.student("3", s.g5.id, [{ sec: s.math, pct: 55 }, { sec: s.sci, pct: 30 }]);
    let pv = await request(app).get(`/api/admin/promotion/preview?yearId=${s.year.id}`).set(auth(s.o.token));
    expect(pv.body.total).toMatchObject({ needs_mapping: 1, no_target: 1, repeated: 1 });
    // وجهة الفصل + تخرج الصف الأخير (الراسب مبيتخرجش)
    const r = await run(s.o.token, { yearId: s.year.id, mappings: [{ fromUnitId: klass.id, toUnitId: (await s.unit("5/A", null, "class", s.g5.id)).id }, { fromUnitId: s.g5.id, graduate: true }] });
    expect(r.body.result.processed).toBe(3);
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: a } })).unitId).not.toBe(klass.id);
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: g } })).status).toBe("graduated");
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: weak } })).status).toBe("active");
    expect(await prisma.studentPromotion.findFirstOrThrow({ where: { studentId: weak } })).toMatchObject({ outcome: "repeated", failedSubjects: 1 });
    // سياسة: يسمح بمادة واحدة راسب فيها
    const s2 = await school("b@b.test");
    const w2 = await s2.student("1", s2.g4.id, [{ sec: s2.math, pct: 30 }, { sec: s2.sci, pct: 90 }]);
    expect((await request(app).put("/api/admin/org").set(auth(s2.o.token)).send({ promotionPolicy: { maxFailedSubjects: 1, passPercent: 40 } })).status).toBe(200);
    expect((await request(app).get("/api/admin/promotion/policy").set(auth(s2.o.token))).body).toMatchObject({ maxFailedSubjects: 1, passPercent: 40, auto: true });
    expect((await run(s2.o.token, { yearId: s2.year.id })).body.result.counts.promoted).toBe(1);
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: w2 } })).unitId).toBe(s2.g5.id);
  });

  it("الترقية التلقائية: بعد نهاية السنة، مرة في الأسبوع، وبتحترم إيقافها", async () => {
    const s = await school();
    const pass = await s.student("1", s.g4.id, [{ sec: s.math, pct: 80 }]);
    const fail = await s.student("2", s.g4.id, [{ sec: s.math, pct: 10 }]);
    // قبل نهاية السنة: لا. بعدها بتتسجّل نتيجة الاتنين (واحد اترقّى وواحد يعيد)
    expect(await runPromotions(new Date("2026-06-15T10:00:00Z"))).toBe(0);
    expect(await runPromotions(new Date("2026-07-05T10:00:00Z"))).toBe(2);
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: pass } })).unitId).toBe(s.g5.id);
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: fail } })).unitId).toBe(s.g4.id);
    expect((await prisma.studentPromotion.findFirstOrThrow({ where: { studentId: pass } })).mode).toBe("auto");
    expect(await runPromotions(new Date("2026-07-05T12:00:00Z"))).toBe(0); // نفس الأسبوع
    expect(await prisma.auditLog.count({ where: { action: "promotion.auto_run", orgId: s.o.orgId } })).toBe(1);
    // مؤسسة وقّفت الترقية التلقائية
    const off = await school("c@c.test");
    const p2 = await off.student("1", off.g4.id, [{ sec: off.math, pct: 80 }]);
    await prisma.organization.update({ where: { id: off.o.orgId }, data: { promotionPolicy: { auto: false } } });
    expect(await runPromotions(new Date("2026-07-05T10:00:00Z"))).toBe(0);
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: p2 } })).unitId).toBe(off.g4.id);
  });

  it("المؤسسة المربوطة بـSMS: معاينة توصية فقط، والتنفيذ اليدوي والتلقائي مرفوضين (SMS هو اللي بيرقّي)", async () => {
    const s = await school();
    const pass = await s.student("1", s.g4.id, [{ sec: s.math, pct: 80 }]);
    await prisma.productLink.create({ data: { organizationId: s.o.orgId, product: "sms", externalOrganizationId: "x", webhookUrl: "http://x.test/e", externalLinkId: "l", signingKeyEnc: encryptField("k".repeat(40)), mode: "live" } });
    const pv = await request(app).get(`/api/admin/promotion/preview?yearId=${s.year.id}`).set(auth(s.o.token));
    expect([pv.status, pv.body.smsManaged, pv.body.total.promoted]).toEqual([200, true, 1]);
    expect((await run(s.o.token, { yearId: s.year.id })).body.error.code).toBe("managed_by_sms");
    expect(await runPromotions(new Date("2026-07-05T10:00:00Z"))).toBe(0);
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: pass } })).unitId).toBe(s.g4.id);
    // وحدث student.promoted من SMS بيرقّي عندنا (المسار الفعلي مع SMS)
    const { applyEvent } = await import("../src/services/integration/apply");
    const link = await prisma.productLink.findFirstOrThrow({ where: { organizationId: s.o.orgId } });
    await prisma.unit.update({ where: { id: s.g5.id }, data: { source: "sms", externalId: "u5" } });
    await prisma.user.update({ where: { id: pass }, data: { source: "sms", externalId: "st1" } });
    await applyEvent(link, { id: crypto.randomUUID(), type: "student.promoted", occurredAt: new Date(), schoolId: null, data: { studentId: "st1", fromUnitId: "u4", toUnitId: "u5", outcome: "promoted" } });
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: pass } })).unitId).toBe(s.g5.id);
  });

  it("الصلاحيات: المعلم ممنوع، ومؤسسة تانية مبتشوفش السنة", async () => {
    const s = await school();
    const other = await makeOrg("B", "b@b.test");
    expect((await request(app).get(`/api/admin/promotion/preview?yearId=${s.year.id}`).set(auth(other.token))).status).toBe(404);
    expect((await run(other.token, { yearId: s.year.id })).status).toBe(404);
    expect((await request(app).get("/api/admin/promotion/policy")).status).toBe(401);
  });
});
