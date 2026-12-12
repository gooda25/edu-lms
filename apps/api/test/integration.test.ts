import http from "node:http";
import type { AddressInfo } from "node:net";
import crypto from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { encryptField } from "../src/core/crypto";
import { prisma } from "../src/core/db";
import { signRequest, verifyRequest } from "../src/core/security";
import { webhookUrlProblem } from "../src/core/safeUrl";
import { processOutbox } from "../src/services/integration/outbox";
import { app, auth, makeOrg } from "./helpers";
import { courseWorld } from "./course-helpers";

const KEY = "k".repeat(48), PATH = "/api/integration/v1/events";
async function linked(over: Record<string, unknown> = {}, name = "A", email = "a@a.test") {
  const o = await makeOrg(name, email);
  const link = await prisma.productLink.create({ data: { organizationId: o.orgId, product: "sms", externalOrganizationId: "sms-org-1", webhookUrl: "http://127.0.0.1:9" + PATH, externalLinkId: "lnk-1", signingKeyEnc: encryptField(KEY), mode: "live", ...over } });
  return { o, link };
}
let seq = 0;
const ev = (type: string, data: object, over: object = {}) => ({ id: `evt-${++seq}-${crypto.randomUUID()}`, type, version: 1, occurredAt: new Date().toISOString(), source: "sms", organizationId: "sms-org-1", schoolId: null, data, ...over });
function send(e: object, o: { key?: string; link?: string; ts?: number; sig?: string; idem?: string } = {}) {
  const raw = JSON.stringify(e), ts = o.ts ?? Math.floor(Date.now() / 1000);
  return request(app).post(PATH).set("content-type", "application/json").set("x-edu-link", o.link ?? "lnk-1").set("x-edu-timestamp", String(ts)).set("idempotency-key", o.idem ?? (e as any).id)
    .set("x-edu-signature", o.sig ?? signRequest(o.key ?? KEY, { timestamp: ts, method: "POST", path: PATH, rawBody: raw })).send(raw);
}
const people = async (orgId: string) => ({ students: await prisma.user.findMany({ where: { orgId, kind: "student" } }), guardians: await prisma.user.findMany({ where: { orgId, kind: "guardian" } }) });

describe("استقبال أحداث SMS: التوقيع والتكرار", () => {
  it("توقيع سليم يتقبل، والتكرار يتعرف عليه، وأي توقيع أو ربط غلط نفس الرد 401", async () => {
    await linked();
    const e = ev("academic_year.created", { academicYearId: "y1", name: "2026/2027", startDate: "2026-09-01", endDate: "2027-06-30", isCurrent: true });
    expect((await send(e)).status).toBe(201);
    const again = await send(e);
    expect([again.status, again.body]).toEqual([200, { ok: true, replay: true }]);
    const bads = await Promise.all([
      send(ev("academic_year.created", {}), { key: "x".repeat(48) }),
      send(ev("academic_year.created", {}), { link: "other" }),
      send(ev("academic_year.created", {}), { ts: Math.floor(Date.now() / 1000) - 3600 }),
      send(ev("academic_year.created", {}), { sig: "sha256=" + "0".repeat(64) }),
      send(ev("academic_year.created", {}, { organizationId: "someone-else" })),
    ]);
    expect(bads.map((r) => r.status)).toEqual([401, 401, 401, 401, 401]);
    expect(new Set(bads.map((r) => JSON.stringify(r.body.error))).size).toBe(1);
    expect((await send(ev("academic_year.created", {}), { idem: "different-key-1" })).status).toBe(400);
    // نوع مش بتاع LMS: 202 ومتجاهل ومبيتخزّنش
    const fin = await send(ev("invoice.created", { invoiceId: "i1" }));
    expect([fin.status, fin.body]).toEqual([202, { ok: true, ignored: true }]);
    expect(await prisma.integrationInbox.count({ where: { type: "invoice.created" } })).toBe(0);
    // ربط موقوف: 401
    await prisma.productLink.updateMany({ data: { status: "paused" } });
    expect((await send(ev("academic_year.created", { academicYearId: "y2", name: "x", startDate: "2026-01-01", endDate: "2026-12-31" }))).status).toBe(401);
    expect(await prisma.academicYear.count()).toBe(1);
  });
});

describe("استقبال أحداث SMS: تطبيق الأشخاص والهيكل", () => {
  it("سنة وترم ووحدة وفصل وطالب وولي أمر وربط، والحساب مبيدخلش بكلمة سر", async () => {
    const { o } = await linked();
    const evs = [
      ev("academic_year.created", { academicYearId: "y1", name: "2026/2027", startDate: "2026-09-01", endDate: "2027-06-30", isCurrent: true }),
      ev("term.created", { termId: "t1", academicYearId: "y1", name: "الترم الأول", startDate: "2026-09-15", endDate: "2027-01-20", isCurrent: true }),
      ev("unit.created", { unitId: "u4", parentId: null, kind: "grade", name: "الصف الرابع", code: "G4", sortOrder: 4, gradeLevel: 4 }),
      ev("section.created", { sectionId: "s4a", unitId: "u4", academicYearId: "y1", name: "4/A", capacity: 30 }),
      ev("student.enrolled", { studentId: "st1", code: "1001", fullName: "منى أحمد", email: "mona@x.test", gender: "female", birthDate: "2016-05-01", status: "active", unitId: "u4", sectionId: "s4a" }),
      ev("guardian.created", { guardianId: "g1", fullName: "أحمد علي", phone: "0100000000", email: "dad@x.test" }),
      ev("guardian.linked", { guardianId: "g1", studentId: "st1", relation: "father", isPrimary: true }),
    ];
    for (const e of evs) expect((await send(e)).status).toBe(201);
    const st = await prisma.user.findFirstOrThrow({ where: { orgId: o.orgId, kind: "student" }, include: { student: { include: { unit: true } }, roles: true } });
    expect([st.source, st.externalId, st.name, st.email, st.student?.studentNo, st.student?.unit?.name, st.student?.unit?.kind, st.roles.length]).toEqual(["sms", "st1", "منى أحمد", "mona@x.test", "1001", "4/A", "class", 1]);
    expect((await prisma.unit.findFirstOrThrow({ where: { orgId: o.orgId, externalId: "u4" } })).gradeLevel).toBe(4);
    expect((await prisma.academicYear.findFirstOrThrow({ where: { orgId: o.orgId } })).isCurrent).toBe(true);
    expect(await prisma.guardianLink.count({ where: { guardian: { orgId: o.orgId } } })).toBe(1);
    // مفيش دخول بكلمة سر
    expect((await request(app).post("/api/auth/login").send({ orgId: o.code, email: "mona@x.test", password: "anything-at-all-123" })).status).toBe(401);
    // التحديث بيغيّر الاسم، والتكرار ما بيعملش نسخة تانية
    await send(ev("student.updated", { studentId: "st1", code: "1001", fullName: "منى أحمد علي" }));
    expect((await people(o.orgId)).students.map((s) => s.name)).toEqual(["منى أحمد علي"]);
  });

  it("الترتيب مقلوب: الطالب قبل الفصل، وربط ولي الأمر قبل إنشائه، والتحديث قبل الإنشاء: كلها معلّقة وبتتحل", async () => {
    const { o } = await linked();
    // تحديث قبل الإنشاء: معلّق
    expect((await send(ev("student.updated", { studentId: "st1", fullName: "منى" }))).status).toBe(201);
    expect((await prisma.integrationInbox.findFirstOrThrow({ where: { type: "student.updated" } })).status).toBe("pending");
    // الطالب قبل الوحدة والفصل: بيتنشأ من غير وحدة والحدث معلّق
    expect((await send(ev("student.enrolled", { studentId: "st1", code: "1001", fullName: "منى أحمد", unitId: "u4", sectionId: "s4a" }))).status).toBe(201);
    expect((await prisma.studentProfile.findFirstOrThrow({ where: { orgId: o.orgId } })).unitId).toBeNull();
    await send(ev("guardian.linked", { guardianId: "g1", studentId: "st1", relation: "mother" }));
    expect(await prisma.guardianLink.count()).toBe(0);
    // وصول الأب ثم الفصل ثم ولي الأمر يفك المعلّق
    await send(ev("unit.created", { unitId: "u4", kind: "grade", name: "الصف الرابع", gradeLevel: 4 }));
    await send(ev("section.created", { sectionId: "s4a", unitId: "u4", name: "4/A", capacity: 30 }));
    await send(ev("guardian.created", { guardianId: "g1", fullName: "أم منى" }));
    expect((await prisma.studentProfile.findFirstOrThrow({ where: { orgId: o.orgId }, include: { unit: true } })).unit?.name).toBe("4/A");
    expect(await prisma.guardianLink.count()).toBe(1);
    expect(await prisma.integrationInbox.count({ where: { status: { in: ["pending", "failed"] } } })).toBe(0);
  });

  it("تخرج ونقل وانسحاب، وحضور بدون تكرار", async () => {
    const { o } = await linked();
    for (const e of [
      ev("unit.created", { unitId: "u1", kind: "grade", name: "أول", gradeLevel: 1 }), ev("section.created", { sectionId: "sa", unitId: "u1", name: "1/A" }),
      ev("student.enrolled", { studentId: "a", code: "1", fullName: "أ", sectionId: "sa" }), ev("student.enrolled", { studentId: "b", code: "2", fullName: "ب", sectionId: "sa" }),
    ]) await send(e);
    const ua = (await prisma.user.findFirstOrThrow({ where: { externalId: "a" } })).id, ub = (await prisma.user.findFirstOrThrow({ where: { externalId: "b" } })).id;
    const c = await prisma.course.create({ data: { orgId: o.orgId, schoolId: (await prisma.school.findFirstOrThrow({ where: { orgId: o.orgId } })).id, code: "M1", name: "رياضيات" } });
    const y = await prisma.academicYear.create({ data: { orgId: o.orgId, name: "y", startsOn: new Date("2026-09-01"), endsOn: new Date("2027-06-30") } });
    const tm = await prisma.term.create({ data: { orgId: o.orgId, yearId: y.id, name: "t", startsOn: new Date("2026-09-01"), endsOn: new Date("2027-01-01") } });
    const sec = await prisma.section.create({ data: { orgId: o.orgId, schoolId: c.schoolId, termId: tm.id, courseId: c.id, name: "S" } });
    await prisma.enrollment.createMany({ data: [ua, ub].map((studentId) => ({ orgId: o.orgId, schoolId: c.schoolId, sectionId: sec.id, studentId })) });
    await send(ev("student.graduated", { studentId: "a", graduatedAt: "2027-06-30" }));
    await send(ev("student.transferred", { studentId: "b", status: "transferred" }));
    expect((await prisma.enrollment.findFirstOrThrow({ where: { studentId: ua } })).status).toBe("completed");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ua } })).status).toBe("active");
    expect((await prisma.enrollment.findFirstOrThrow({ where: { studentId: ub } })).status).toBe("dropped");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ub } })).status).toBe("suspended");
    const att = (status: string) => ev("attendance.recorded", { sectionId: "sa", date: "2026-10-05", records: [{ studentId: "a", status }, { studentId: "b", status: "present" }] });
    await send(att("absent")); await send(att("late"));
    const rows = await prisma.attendanceRecord.findMany({ where: { orgId: o.orgId }, orderBy: { status: "asc" } });
    expect(rows.map((r) => r.status).sort()).toEqual(["late", "present"]);
    // طالب مجهول في الحضور: معلّق بس والباقي اتسجّل
    await send(ev("attendance.recorded", { sectionId: "sa", date: "2026-10-06", records: [{ studentId: "a", status: "present" }, { studentId: "zzz", status: "absent" }] }));
    expect(await prisma.attendanceRecord.count({ where: { date: new Date("2026-10-06") } })).toBe(1);
    expect((await prisma.integrationInbox.findFirstOrThrow({ where: { type: "attendance.recorded" }, orderBy: { receivedAt: "desc" } })).status).toBe("pending");
  });
});

describe("معالج الترحيل من محلي إلى SMS", () => {
  it("300 طالب محلي بتسليمات ودرجات يتربطوا بمعرّفات SMS من غير ما أي درجة تضيع، والتراجع يرجّعهم", async () => {
    const { o } = await linked({ mode: "staging" });
    const schoolId = (await prisma.school.findFirstOrThrow({ where: { orgId: o.orgId } })).id;
    const N = 300;
    const ids = Array.from({ length: N }, () => crypto.randomUUID());
    await prisma.user.createMany({ data: ids.map((id, i) => ({ id, orgId: o.orgId, schoolId, email: `s${i}@x.test`, name: `طالب ${i}`, passwordHash: "x", kind: "student" })) });
    await prisma.studentProfile.createMany({ data: ids.map((id, i) => ({ userId: id, orgId: o.orgId, schoolId, studentNo: String(1000 + i) })) });
    const c = await prisma.course.create({ data: { orgId: o.orgId, schoolId, code: "M1", name: "رياضيات" } });
    const y = await prisma.academicYear.create({ data: { orgId: o.orgId, name: "y", startsOn: new Date("2026-09-01"), endsOn: new Date("2027-06-30") } });
    const tm = await prisma.term.create({ data: { orgId: o.orgId, yearId: y.id, name: "t", startsOn: new Date("2026-09-01"), endsOn: new Date("2027-01-01") } });
    const sec = await prisma.section.create({ data: { orgId: o.orgId, schoolId, termId: tm.id, courseId: c.id, name: "S" } });
    const a = await prisma.assignment.create({ data: { orgId: o.orgId, sectionId: sec.id, title: "واجب", maxPoints: 10, publishedAt: new Date(), createdBy: ids[0]! } });
    await prisma.submission.createMany({ data: ids.map((studentId) => ({ orgId: o.orgId, assignmentId: a.id, studentId, text: "x", score: 8, rawScore: 8, gradedAt: new Date(), returnedAt: new Date() })) });
    // SMS: 300 طالب بنفس الأكواد + 10 جداد، وطالب محلي مالوش مقابل (كود 9999)
    await prisma.user.create({ data: { orgId: o.orgId, schoolId, email: "loc@x.test", name: "محلي بس", passwordHash: "x", kind: "student" } }).then((u) => prisma.studentProfile.create({ data: { userId: u.id, orgId: o.orgId, schoolId, studentNo: "9999" } }));
    for (let i = 0; i < N + 10; i++) expect((await send(ev("student.enrolled", { studentId: `sms-${i}`, code: String(1000 + i), fullName: `طالب ${i}` }))).status).toBe(201);
    // وضع المراجعة: لسه مفيش تطبيق
    expect(await prisma.user.count({ where: { orgId: o.orgId, source: "sms" } })).toBe(0);
    const preview = await request(app).get("/api/admin/integration/migration/preview").set(auth(o.token));
    expect(preview.body).toMatchObject({ mode: "staging", matched: 300, unmatched: 10, localOnly: 1 });
    const before = { subs: await prisma.submission.count({ where: { orgId: o.orgId } }), avg: await prisma.submission.aggregate({ where: { orgId: o.orgId }, _sum: { score: true } }) };
    const commit = await request(app).post("/api/admin/integration/migration/commit").set(auth(o.token)).send({});
    expect(commit.status, JSON.stringify(commit.body)).toBe(200);
    expect(commit.body.result.matched).toBe(300);
    // نفس المعرّفات الداخلية اتربطت، ولا تسليم ولا درجة ضاعت
    const linked300 = await prisma.user.findMany({ where: { orgId: o.orgId, source: "sms", id: { in: ids } } });
    expect(linked300).toHaveLength(300);
    expect(new Set(linked300.map((u) => u.externalId)).size).toBe(300);
    expect(await prisma.submission.count({ where: { orgId: o.orgId } })).toBe(before.subs);
    expect((await prisma.submission.aggregate({ where: { orgId: o.orgId }, _sum: { score: true } }))._sum.score!.toString()).toBe(before.avg._sum.score!.toString());
    expect(await prisma.user.count({ where: { orgId: o.orgId, kind: "student", source: "sms" } })).toBe(310);
    expect((await prisma.productLink.findFirstOrThrow({ where: { organizationId: o.orgId } })).mode).toBe("live");
    expect((await request(app).post("/api/admin/integration/migration/commit").set(auth(o.token)).send({})).status).toBe(409);
    // بعد الترحيل الحدث الجديد بيتطبّق على نفس المستخدم
    await send(ev("student.updated", { studentId: "sms-0", fullName: "اسم جديد" }));
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ids[0]! } })).name).toBe("اسم جديد");
    // تراجع
    const rev = await request(app).post("/api/admin/integration/migration/revert").set(auth(o.token)).send({});
    expect(rev.body.result.restored).toBe(300);
    expect(await prisma.user.count({ where: { orgId: o.orgId, source: "local", id: { in: ids } } })).toBe(300);
    expect((await prisma.productLink.findFirstOrThrow({ where: { organizationId: o.orgId } })).status).toBe("paused");
    expect(await prisma.submission.count({ where: { orgId: o.orgId } })).toBe(before.subs);
  });

  it("أكواد مكررة تمنع الترحيل، والصلاحية لمدير المؤسسة بس، ومؤسسة تانية مبتشوفش", async () => {
    const { o } = await linked({ mode: "staging" });
    const schoolId = (await prisma.school.findFirstOrThrow({ where: { orgId: o.orgId } })).id;
    for (const [i, no] of ["1", "2"].entries()) { const u = await prisma.user.create({ data: { orgId: o.orgId, schoolId, email: `l${i}@x.test`, name: `ل${i}`, passwordHash: "x", kind: "student" } }); await prisma.studentProfile.create({ data: { userId: u.id, orgId: o.orgId, schoolId, studentNo: no } }); }
    await send(ev("student.enrolled", { studentId: "a", code: "1", fullName: "أ" })); await send(ev("student.enrolled", { studentId: "b", code: "1", fullName: "ب" }));
    expect((await request(app).get("/api/admin/integration/migration/preview").set(auth(o.token))).body.conflicts).toHaveLength(2);
    expect((await request(app).post("/api/admin/integration/migration/commit").set(auth(o.token)).send({})).body.error.code).toBe("migration_conflicts");
    const other = await makeOrg("B", "b@b.test");
    expect((await request(app).get("/api/admin/integration/status").set(auth(other.token))).body.linked).toBe(false);
    expect((await request(app).get("/api/admin/integration/migration/preview").set(auth(other.token))).status).toBe(404);
  });
});

// مستقبِل تجريبي: بيتحقق من التوقيع بنفس مفتاح الربط ويرد بحسب السيناريو
function receiver(handler: (n: number) => number) {
  const got: { body: any; headers: http.IncomingHttpHeaders; ok: boolean }[] = [];
  const server = http.createServer((req, res) => {
    let raw = ""; req.on("data", (c) => (raw += c)); req.on("end", () => {
      const ok = verifyRequest(KEY, { timestamp: String(req.headers["x-edu-timestamp"]), method: "POST", path: req.url!, rawBody: raw, signature: String(req.headers["x-edu-signature"]) });
      got.push({ body: JSON.parse(raw), headers: req.headers, ok });
      res.statusCode = handler(got.length); res.end("{}");
    });
  });
  return new Promise<{ url: string; got: typeof got; close: () => void }>((r) => server.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${PATH}`, got, close: () => server.close() })));
}

describe("إرسال الدرجات إلى SMS", () => {
  it("إقفال الدرجات يبعت grade.posted بتوقيع صحيح لطلاب SMS بس، وبيعيد عند 5xx، وبيوقف عند 4xx", async () => {
    const w = await courseWorld();
    const rx = await receiver((n) => (n === 1 ? 500 : 200));
    await prisma.productLink.create({ data: { organizationId: w.o.orgId, product: "sms", externalOrganizationId: "sms-org-1", webhookUrl: rx.url, externalLinkId: "lnk-9", signingKeyEnc: encryptField(KEY), mode: "live" } });
    // منى مربوطة بـSMS وليلى لأ
    await prisma.user.update({ where: { id: w.studentId["1"]! }, data: { source: "sms", externalId: "sms-mona" } });
    const t1 = await w.login("t1@x.test");
    const a = await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title: "واجب", maxPoints: 10, publish: true, dueAt: new Date(Date.now() - 864e5).toISOString() });
    const mona = await w.login(await w.emailOf("1"));
    const sub = await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(mona)).send({ text: "x" });
    await request(app).post(`/api/courses/submissions/${sub.body.id}/grade`).set(auth(t1)).send({ score: 9, returnToStudent: true });
    expect((await request(app).post(`/api/courses/${w.A}/finalize`).set(auth(t1)).send({})).status).toBe(200);
    const rows = await prisma.integrationOutbox.findMany({ where: { orgId: w.o.orgId }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => (r.payload as any).data.kind).sort()).toEqual(["assignment", "final"]);
    const final = rows.find((r) => (r.payload as any).data.kind === "final")!.payload as any;
    expect(final).toMatchObject({ type: "grade.posted", version: 1, source: "lms", organizationId: w.o.orgId, data: { studentId: "sms-mona", courseCode: "M4", kind: "final", score: "90.00", maxScore: "100.00", letter: "A" } });
    // أول دفعة: واحد بيرجع 500 (إعادة)، والتاني 200
    const t0 = new Date();
    const r1 = await processOutbox({ now: t0 });
    expect(r1).toMatchObject({ claimed: 2, sent: 1, retried: 1 });
    expect(rx.got.every((g) => g.ok && g.headers["x-edu-link"] === "lnk-9" && g.headers["idempotency-key"] === g.body.id)).toBe(true);
    const pending = await prisma.integrationOutbox.findFirstOrThrow({ where: { status: "pending" } });
    expect(pending.lastError).toBe("http_500");
    expect(+pending.nextAttemptAt! - +t0).toBe(60000); // أول إعادة بعد دقيقة
    expect((await processOutbox({ now: new Date(+t0 + 30_000) })).claimed).toBe(0);
    expect((await processOutbox({ now: new Date(+t0 + 61_000) })).sent).toBe(1);
    expect(await prisma.integrationOutbox.count({ where: { status: "sent" } })).toBe(2);
    expect(rx.got.filter((g) => g.body.id === pending.eventId)).toHaveLength(2); // نفس id في الإعادة (idempotent عند المستقبِل)
    rx.close();
  });

  it("رفض 4xx نهائي (dead) يظهر لمدير المؤسسة ويقدر يعيده، وغياب الربط ما بيولّدش أحداث", async () => {
    const { o, link } = await linked();
    const rx = await receiver((n) => (n === 1 ? 422 : 200));
    await prisma.productLink.update({ where: { id: link.id }, data: { webhookUrl: rx.url } });
    const { emitEvent } = await import("../src/services/integration/outbox");
    expect(await emitEvent(o.orgId, "grade.posted", { studentId: "x" })).toBe(1);
    expect((await processOutbox()).dead).toBe(1);
    const dead = await request(app).get("/api/admin/integration/outbox?status=dead").set(auth(o.token));
    expect(dead.body.items).toHaveLength(1);
    expect(dead.body.items[0].lastError).toBe("http_422");
    expect((await request(app).post(`/api/admin/integration/outbox/${dead.body.items[0].id}/retry`).set(auth(o.token))).status).toBe(200);
    expect((await processOutbox()).sent).toBe(1);
    // ربط موقوف أو بدون مفتاح: مفيش أحداث
    await prisma.productLink.update({ where: { id: link.id }, data: { status: "paused" } });
    expect(await emitEvent(o.orgId, "grade.posted", { studentId: "x" })).toBe(0);
    rx.close();
  });

  it("عنوان التسليم: في الإنتاج https بس وبدون عناوين داخلية", () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      expect(webhookUrlProblem("https://sms.example.com/api/integration/v1/events")).toBeNull();
      for (const u of ["http://sms.example.com/x", "https://localhost/x", "https://127.0.0.1/x", "https://169.254.169.254/latest", "https://10.0.0.5/x", "https://192.168.1.1/x", "https://svc.internal/x", "https://[::1]/x", "ftp://x.test/a", "javascript:alert(1)"]) expect(webhookUrlProblem(u), u).not.toBeNull();
    } finally { process.env.NODE_ENV = prev; }
  });
});

describe("المؤسسة على SMS: قراءة فقط، وتزامن، وانقطاع ثم رجوع", () => {
  it("الأشخاص والهيكل والسنوات قراءة فقط بعد التحويل، والمقررات والشعب لسه محلية", async () => {
    const { o, link } = await linked({ mode: "staging" });
    // في وضع المراجعة لسه مسموح
    const y = await request(app).post("/api/admin/academic/years").set(auth(o.token)).send({ name: "2026/2027", startsOn: "2026-09-01", endsOn: "2027-06-30" });
    expect(y.status).toBe(201);
    await prisma.productLink.update({ where: { id: link.id }, data: { mode: "live" } });
    for (const [path, body] of [["/api/admin/academic/years", { name: "2027/2028", startsOn: "2027-09-01", endsOn: "2028-06-30" }], ["/api/admin/academic/terms", { yearId: y.body.id, name: "x", startsOn: "2026-09-15", endsOn: "2027-01-20" }], ["/api/admin/academic/units", { kind: "grade", name: "x" }], ["/api/admin/people/students/promote", { fromUnitId: "a", toUnitId: "b" }]] as const) {
      const r = await request(app).post(path).set(auth(o.token)).send(body);
      expect([path, r.status, r.body.error?.code]).toEqual([path, 409, "managed_by_sms"]);
    }
    expect((await request(app).post("/api/admin/import/students?mode=preview").set(auth(o.token)).set("content-type", "text/csv").send("studentNo,name\n1,a")).body.error.code).toBe("managed_by_sms");
    // المقررات (ملك LMS) لسه تتعمل
    expect((await request(app).post("/api/admin/academic/courses").set(auth(o.token)).send({ code: "M1", name: "رياضيات" })).status).toBe(201);
    // ربط موقوف: يرجع التعديل المحلي
    await prisma.productLink.update({ where: { id: link.id }, data: { status: "paused" } });
    expect((await request(app).post("/api/admin/academic/years").set(auth(o.token)).send({ name: "2027/2028", startsOn: "2027-09-01", endsOn: "2028-06-30" })).status).toBe(201);
  });

  it("3 عمال في نفس اللحظة: كل حدث يتبعت مرة واحدة", async () => {
    const { o, link } = await linked();
    const rx = await receiver(() => 200);
    await prisma.productLink.update({ where: { id: link.id }, data: { webhookUrl: rx.url } });
    const { emitEvent } = await import("../src/services/integration/outbox");
    for (let i = 0; i < 40; i++) await emitEvent(o.orgId, "grade.posted", { studentId: `s${i}`, n: i });
    const rs = await Promise.all([processOutbox({ limit: 15 }), processOutbox({ limit: 15 }), processOutbox({ limit: 15 }), processOutbox({ limit: 15 })]);
    await processOutbox({ limit: 50 });
    expect(rs.reduce((a, r) => a + r.sent, 0) + 0).toBeLessThanOrEqual(40);
    expect(rx.got).toHaveLength(40);
    expect(new Set(rx.got.map((g) => g.body.id)).size).toBe(40);
    expect(await prisma.integrationOutbox.count({ where: { status: "sent" } })).toBe(40);
    rx.close();
  });

  it("الربط وقف ساعتين ورجع: SMS بيعيد كل اللي فات ومفيش تكرار ولا فقد", async () => {
    const { o, link } = await linked();
    const evs = Array.from({ length: 5 }, (_, i) => ev("unit.created", { unitId: `u${i}`, kind: "grade", name: `صف ${i}`, gradeLevel: i + 1 }));
    await send(evs[0]!); await send(evs[1]!);
    await prisma.productLink.update({ where: { id: link.id }, data: { status: "paused" } });
    for (const e of evs.slice(2)) expect((await send(e)).status).toBe(401); // SMS هيعيد لأنها 401 مش 2xx
    await prisma.productLink.update({ where: { id: link.id }, data: { status: "active" } });
    const replies = [];
    for (const e of evs) replies.push((await send(e)).status); // إعادة كاملة: القديم replay والجديد 201
    expect(replies).toEqual([200, 200, 201, 201, 201]);
    expect(await prisma.unit.count({ where: { orgId: o.orgId } })).toBe(5);
    expect(await prisma.integrationInbox.count({ where: { orgId: o.orgId } })).toBe(5);
  });
});


describe("درجة الاختبار وإكمال المقرر إلى SMS", () => {
  it("grade.posted بنوع quiz لطلاب SMS بس، وcourse.completed مرة واحدة بعد آخر درس والدرجات النهائية بأي ترتيب", async () => {
    const w = await courseWorld();
    await prisma.productLink.create({ data: { organizationId: w.o.orgId, product: "sms", externalOrganizationId: "sms-org-1", webhookUrl: "http://127.0.0.1:9/x", externalLinkId: "lnk-3", signingKeyEnc: encryptField(KEY), mode: "live" } });
    await prisma.user.update({ where: { id: w.studentId["1"]! }, data: { source: "sms", externalId: "sms-mona" } }); // ليلى مش مربوطة
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3"));
    const events = async (type: string) => (await prisma.integrationOutbox.findMany({ where: { orgId: w.o.orgId, type } })).map((r: any) => r.payload.data);

    // اختبار: منى (مربوطة) وليلى (لأ)
    const q = await request(app).post(`/api/courses/${w.A}/quizzes`).set(auth(t1)).send({ title: "اختبار الكسور", maxAttempts: 2 });
    const qq = await request(app).post(`/api/courses/quizzes/${q.body.id}/questions`).set(auth(t1)).send({ kind: "true_false", text: "س", correctBool: true, points: 4 });
    await request(app).patch(`/api/courses/quizzes/${q.body.id}`).set(auth(t1)).send({ publish: true });
    for (const tok of [mona, laila]) {
      const st = await request(app).post(`/api/courses/quizzes/${q.body.id}/start`).set(auth(tok));
      await request(app).post(`/api/courses/attempts/${st.body.attemptId}/submit`).set(auth(tok)).send({ answers: { [qq.body.id]: "true" } });
    }
    const qe = await events("grade.posted");
    expect(qe).toHaveLength(1);
    expect(qe[0]).toMatchObject({ studentId: "sms-mona", kind: "quiz", title: "اختبار الكسور", score: "4.00", maxScore: "4.00", courseCode: "M4" });
    expect(qe[0].externalRef).toBeTruthy();
    // محاولة تانية = حدث تاني بمرجع مختلف
    const st2 = await request(app).post(`/api/courses/quizzes/${q.body.id}/start`).set(auth(mona));
    await request(app).post(`/api/courses/attempts/${st2.body.attemptId}/submit`).set(auth(mona)).send({ answers: { [qq.body.id]: "false" } });
    const qe2 = await events("grade.posted");
    expect(new Set(qe2.map((e: any) => e.externalRef)).size).toBe(2);

    // إكمال المقرر: درسين، منى تخلّصهم، والدرجات تتثبّت. بترتيب: درس أول، إقفال، درس تاني
    const m = await request(app).post(`/api/courses/${w.A}/modules`).set(auth(t1)).send({ title: "وحدة", publish: true });
    const l = [] as string[];
    for (const title of ["درس 1", "درس 2"]) l.push((await request(app).post(`/api/courses/modules/${m.body.id}/lessons`).set(auth(t1)).send({ title, kind: "text", body: "ن", publish: true })).body.id);
    await request(app).post(`/api/courses/lessons/${l[0]}/complete`).set(auth(mona)).send({ done: true });
    await request(app).post(`/api/courses/${w.A}/finalize`).set(auth(t1)).send({});
    expect(await events("course.completed")).toHaveLength(0); // لسه درس ناقص
    await request(app).post(`/api/courses/lessons/${l[1]}/complete`).set(auth(mona)).send({ done: true });
    const ce = await events("course.completed");
    expect(ce).toHaveLength(1);
    expect(ce[0]).toMatchObject({ studentId: "sms-mona", courseCode: "M4", courseName: "رياضيات", termName: "الترم الأول" });
    expect(ce[0].letter).toBeTruthy();
    // إعادة الإكمال مابتكرّرش الحدث
    await request(app).post(`/api/courses/lessons/${l[1]}/complete`).set(auth(mona)).send({ done: true });
    expect(await events("course.completed")).toHaveLength(1);
    // ليلى (مش مربوطة) مابتبعتش حاجة حتى لو خلّصت
    for (const id of l) await request(app).post(`/api/courses/lessons/${id}/complete`).set(auth(laila)).send({ done: true });
    expect(await events("course.completed")).toHaveLength(1);
  });
});

describe("إكمال المقرر عند الإقفال", () => {
  it("لو الدروس خلصت قبل إقفال الدرجات النهائية، الإقفال هو اللي يبعت الإكمال", async () => {
    const w = await courseWorld();
    await prisma.productLink.create({ data: { organizationId: w.o.orgId, product: "sms", externalOrganizationId: "sms-org-1", webhookUrl: "http://127.0.0.1:9/x", externalLinkId: "lnk-4", signingKeyEnc: encryptField(KEY), mode: "live" } });
    await prisma.user.update({ where: { id: w.studentId["1"]! }, data: { source: "sms", externalId: "sms-mona" } });
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const m = await request(app).post(`/api/courses/${w.A}/modules`).set(auth(t1)).send({ title: "وحدة", publish: true });
    const l = (await request(app).post(`/api/courses/modules/${m.body.id}/lessons`).set(auth(t1)).send({ title: "درس", kind: "text", body: "ن", publish: true })).body.id;
    await request(app).post(`/api/courses/lessons/${l}/complete`).set(auth(mona)).send({ done: true });
    expect(await prisma.integrationOutbox.count({ where: { type: "course.completed" } })).toBe(0); // مفيش تقدير نهائي لسه
    await request(app).post(`/api/courses/${w.A}/finalize`).set(auth(t1)).send({});
    expect(await prisma.integrationOutbox.count({ where: { type: "course.completed" } })).toBe(1);
  });
});
