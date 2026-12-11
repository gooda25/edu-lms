import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { encryptField } from "../src/core/crypto";
import { root } from "../src/core/uploads";
import { prisma } from "../src/core/db";
import { applyEvent } from "../src/services/integration/apply";
import { app, auth, STRONG } from "./helpers";
import { courseWorld, PDF, uploadFile } from "./course-helpers";

async function setup() {
  const w = await courseWorld();
  const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), dad = await w.login("dad@x.test");
  const a = await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title: "واجب", maxPoints: 10, publish: true });
  const up = await uploadFile(mona, w.A, "submission", "حل.pdf", PDF());
  const sub = await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(mona)).send({ text: "إجابتي الخاصة جدًا", fileIds: [up.fileId!] });
  await request(app).post(`/api/courses/submissions/${sub.body.id}/grade`).set(auth(t1)).send({ score: 9, feedback: "ممتاز", returnToStudent: true });
  const th = await request(app).post(`/api/courses/${w.A}/threads`).set(auth(mona)).send({ subject: "سؤال", body: "رقمي 01000000000", recipientIds: [w.users["t1@x.test"]!.id] });
  await request(app).post(`/api/me/children/${w.studentId["1"]}/consent`).set(auth(dad)).send({ kind: "data_processing", granted: true });
  return { w, t1, mona, dad, subId: sub.body.id as string, threadId: th.body.id as string };
}

describe("حقوق الأفراد: تصدير ومسح", () => {
  it("الأدمن يصدّر بيانات طالب كاملة، وولي الأمر يصدّر بيانات ابنه، والطالب بياناته هو", async () => {
    const s = await setup();
    const id = s.w.studentId["1"]!;
    const ex = await request(app).get(`/api/admin/privacy/students/${id}/export`).set(auth(s.w.o.token));
    expect(ex.status).toBe(200);
    expect(ex.headers["content-disposition"]).toMatch(/attachment/);
    expect(ex.body).toMatchObject({ format: "lms-person-export/v1", person: { id, name: "منى أحمد" } });
    expect(ex.body.submissions[0]).toMatchObject({ assignment: "واجب", text: "إجابتي الخاصة جدًا", feedback: "ممتاز" });
    expect(ex.body.messagesSent[0].body).toContain("01000000000");
    expect(ex.body.guardianLinks.guardians.map((g: any) => g.email)).toContain("dad@x.test");
    expect(JSON.stringify(ex.body)).not.toMatch(/passwordHash|totpSecret|nationalIdEnc/);
    expect((await request(app).get(`/api/me/children/${id}/export`).set(auth(s.dad))).body.person.id).toBe(id);
    expect((await request(app).get("/api/me/privacy/export").set(auth(s.mona))).body.person.id).toBe(id);
    // ولي أمر طفل تاني، ومعلم من غير صلاحية
    expect((await request(app).get(`/api/me/children/${s.w.studentId["3"]}/export`).set(auth(s.dad))).status).toBe(404);
    expect((await request(app).get(`/api/admin/privacy/students/${id}/export`).set(auth(s.t1))).status).toBe(403);
    expect(await prisma.auditLog.count({ where: { action: "privacy.exported" } })).toBe(3);
  });

  it("المسح بيشيل الهوية والمحتوى الشخصي ويحتفظ بالدرجات والتسجيلات، ومتكرر من غير ضرر", async () => {
    const s = await setup();
    const id = s.w.studentId["1"]!;
    const file = await prisma.fileObject.findFirstOrThrow({ where: { createdBy: id } });
    const onDisk = path.resolve(root(), file.path);
    await fs.stat(onDisk);
    expect((await request(app).post(`/api/admin/privacy/students/${id}/erase`).set(auth(s.w.o.token)).send({ reason: "طلب ولي الأمر" })).status).toBe(400); // لازم confirm
    expect((await request(app).post(`/api/admin/privacy/students/${id}/erase`).set(auth(s.w.o.token)).send({ reason: "x", confirm: true })).status).toBe(400); // سبب قصير
    const r = await request(app).post(`/api/admin/privacy/students/${id}/erase`).set(auth(s.w.o.token)).send({ reason: "طلب ولي الأمر حذف البيانات", confirm: true });
    expect(r.body.result).toEqual({ erased: true, already: false });
    const u = await prisma.user.findUniqueOrThrow({ where: { id }, select: { name: true, email: true, phone: true, status: true, erasedAt: true, passwordHash: true } });
    expect(u).toMatchObject({ name: "بيانات محذوفة", email: `erased-${id}@noreply.invalid`, phone: null, status: "suspended", passwordHash: "!erased" });
    expect(u.erasedAt).toBeTruthy();
    expect(await prisma.studentProfile.findUniqueOrThrow({ where: { userId: id } })).toMatchObject({ gender: null, birthDate: null, nationalIdEnc: null });
    // المحتوى الشخصي اتمسح
    expect(await prisma.submission.findUniqueOrThrow({ where: { id: s.subId } })).toMatchObject({ text: null, feedback: null, fileIds: [] });
    expect((await prisma.message.findFirstOrThrow({ where: { threadId: s.threadId, senderId: id } })).body).toBe("[محذوف]");
    await expect(fs.stat(onDisk)).rejects.toThrow(); // الملف اتمسح من القرص
    expect(await prisma.fileObject.count({ where: { createdBy: id } })).toBe(0);
    expect(await prisma.guardianLink.count({ where: { studentId: id } })).toBe(0);
    expect(await prisma.refreshToken.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.consent.count({ where: { studentId: id, withdrawnAt: null } })).toBe(0);
    // السجل الأكاديمي محفوظ من غير هوية
    expect((await prisma.submission.findUniqueOrThrow({ where: { id: s.subId } })).score!.toString()).toBe("9");
    expect(await prisma.enrollment.count({ where: { studentId: id } })).toBeGreaterThan(0);
    // مفيش دخول، وتكرار المسح آمن
    expect((await request(app).post("/api/auth/login").send({ orgId: s.w.o.code, email: `erased-${id}@noreply.invalid`, password: STRONG })).status).toBe(401);
    expect((await request(app).post(`/api/admin/privacy/students/${id}/erase`).set(auth(s.w.o.token)).send({ reason: "تكرار الطلب", confirm: true })).body.result.already).toBe(true);
    // التدقيق بيحتفظ بالسبب والمعرّف من غير اسم
    const au = await prisma.auditLog.findFirstOrThrow({ where: { action: "privacy.erased" } });
    expect(JSON.stringify(au)).not.toContain("منى");
  });

  it("النطاق: مؤسسة تانية وفرع تاني وولي أمر مش مربوط ممنوعين، ومسح ولي الأمر بيشيل هويته", async () => {
    const s = await setup();
    const other = await courseWorld();
    expect((await request(app).post(`/api/admin/privacy/students/${s.w.studentId["1"]}/erase`).set(auth(other.o.token)).send({ reason: "محاولة من مؤسسة تانية", confirm: true })).status).toBe(404);
    expect((await request(app).post(`/api/admin/privacy/guardians/${s.w.studentId["1"]}/erase`).set(auth(s.w.o.token)).send({ reason: "نوع غلط من الشخص", confirm: true })).status).toBe(404); // ده طالب مش ولي أمر
    const dadId = s.w.users["dad@x.test"]!.id;
    expect((await request(app).post(`/api/admin/privacy/guardians/${dadId}/erase`).set(auth(s.w.o.token)).send({ reason: "طلب ولي الأمر", confirm: true })).status).toBe(200);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: dadId } })).toMatchObject({ name: "بيانات محذوفة", phone: null, status: "suspended" });
    expect(await prisma.guardianLink.count({ where: { guardianId: dadId } })).toBe(0);
    // ابنه لسه موجود بهويته
    expect((await prisma.user.findUniqueOrThrow({ where: { id: s.w.studentId["1"]! } })).name).toBe("منى أحمد");
  });

  it("حدث المسح من SMS (بيانات محذوفة) بيمسح عندنا، وأي تحديث بعده بيتتجاهل", async () => {
    const s = await setup();
    const link = await prisma.productLink.create({ data: { organizationId: s.w.o.orgId, product: "sms", externalOrganizationId: "o", webhookUrl: "http://x.test/e", externalLinkId: "l", signingKeyEnc: encryptField("k".repeat(40)), mode: "live" } });
    await prisma.user.update({ where: { id: s.w.studentId["1"]! }, data: { source: "sms", externalId: "st-mona" } });
    const ev = (data: object, type = "student.updated") => applyEvent(link, { id: crypto.randomUUID(), type, occurredAt: new Date(), schoolId: null, data });
    await ev({ studentId: "st-mona", code: "1", fullName: "بيانات محذوفة" });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: s.w.studentId["1"]! } });
    expect([u.name, u.status, !!u.erasedAt]).toEqual(["بيانات محذوفة", "suspended", true]);
    await ev({ studentId: "st-mona", code: "1", fullName: "اسم تاني", email: "back@x.test" }); // لازم يتجاهل
    expect((await prisma.user.findUniqueOrThrow({ where: { id: s.w.studentId["1"]! } })).name).toBe("بيانات محذوفة");
    // حدث مسح لطالب مش موجود عندنا: بيعدّي من غير خطأ
    await ev({ studentId: "never-seen", fullName: "بيانات محذوفة" });
  });
});
