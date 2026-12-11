import crypto from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { encryptField } from "../src/core/crypto";
import { prisma } from "../src/core/db";
import { applyEvent } from "../src/services/integration/apply";
import { app, auth, STRONG } from "./helpers";
import { courseWorld } from "./course-helpers";

async function world() {
  const w = await courseWorld();
  const link = await prisma.productLink.create({ data: { organizationId: w.o.orgId, product: "sms", externalOrganizationId: "sms-org-1", webhookUrl: "http://x.test/e", externalLinkId: "lnk", signingKeyEnc: encryptField("k".repeat(40)), mode: "live" } });
  await prisma.user.update({ where: { id: w.studentId["1"]! }, data: { source: "sms", externalId: "st-mona" } });
  const ev = (type: string, data: object) => applyEvent(link, { id: crypto.randomUUID(), type, occurredAt: new Date(), schoolId: null, data });
  const hold = (id = "h1") => ev("student.access_held", { studentId: "st-mona", studentCode: "1", holdId: id, reason: "administrative", since: new Date().toISOString() });
  const release = (id = "h1") => ev("student.access_released", { studentId: "st-mona", studentCode: "1", holdId: id, releasedAt: new Date().toISOString() });
  const mona = await w.login(await w.emailOf("1"));
  const monaEmail = await w.emailOf("1");
  return { w, link, hold, release, mona, monaEmail, ev };
}
const toggle = (t: string, on: boolean) => request(app).put("/api/admin/org").set(auth(t)).send({ honorAccessHolds: on });

describe("إيقاف الطالب إداريًا (من SMS)", () => {
  it("مقفول افتراضيًا: الحدث بيتسجّل والطالب شغال عادي", async () => {
    const x = await world();
    await x.hold();
    expect(await prisma.accessHold.count({ where: { status: "active" } })).toBe(1);
    expect((await request(app).get("/api/courses").set(auth(x.mona))).status).toBe(200);
    expect((await request(app).get("/api/admin/integration/holds").set(auth(x.w.o.token))).body).toMatchObject({ enabled: false, total: 1 });
  });

  it("بعد التفعيل: الدخول والجلسة والـrefresh والتسليم والاختبار ممنوعين، وبياناته محفوظة، وولي الأمر شغال", async () => {
    const x = await world();
    const t1 = await x.w.login("t1@x.test"), dad = await x.w.login("dad@x.test");
    // تكليف واختبار ودرجة موجودين قبل الإيقاف
    const a = await request(app).post(`/api/courses/${x.w.A}/assignments`).set(auth(t1)).send({ title: "واجب", maxPoints: 10, publish: true });
    const sub = await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(x.mona)).send({ text: "حلي" });
    await request(app).post(`/api/courses/submissions/${sub.body.id}/grade`).set(auth(t1)).send({ score: 8, returnToStudent: true });
    const q = await request(app).post(`/api/courses/${x.w.A}/quizzes`).set(auth(t1)).send({ title: "كويز", maxAttempts: 1 });
    await request(app).post(`/api/courses/quizzes/${q.body.id}/questions`).set(auth(t1)).send({ kind: "true_false", text: "؟", correctBool: true, points: 1 });
    await request(app).patch(`/api/courses/quizzes/${q.body.id}`).set(auth(t1)).send({ publish: true });
    await request(app).post(`/api/me/children/${x.w.studentId["1"]}/consent`).set(auth(dad)).send({ kind: "data_processing", granted: true });
    // جلسة موبايل مفتوحة قبل الإيقاف (refresh token)
    const nat = await request(app).post("/api/auth/login").set("x-client", "native").send({ orgId: x.w.o.code, email: x.monaEmail, password: STRONG });
    const before = { refresh: nat.body.refreshToken as string, subs: await prisma.submission.count(), grade: (await prisma.submission.findFirstOrThrow({ where: { id: sub.body.id } })).score!.toString() };

    expect((await toggle(x.w.o.token, true)).status).toBe(200);
    await x.hold();
    const blocked = async (r: request.Test) => { const res = await r; return [res.status, res.body.error?.code]; };
    expect(await blocked(request(app).get("/api/courses").set(auth(x.mona)))).toEqual([403, "access_held"]);
    expect(await blocked(request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(x.mona)).send({ text: "تاني" }))).toEqual([403, "access_held"]);
    expect(await blocked(request(app).post(`/api/courses/quizzes/${q.body.id}/start`).set(auth(x.mona)).send({}))).toEqual([403, "access_held"]);
    // الدخول بكلمة السر الصحيحة: رسالة الإيقاف. والغلط: رسالة الدخول العادية (مبنكشفش حالة الحساب)
    const cred = (await prisma.user.findUniqueOrThrow({ where: { id: x.w.studentId["1"]! } })).email;
    expect(cred).toBe(x.monaEmail);
    const wrong = await request(app).post("/api/auth/login").send({ orgId: x.w.o.code, email: x.monaEmail, password: "wrong-password-123" });
    expect(wrong.body.error.code).toBe("invalid_credentials");
    const right = await request(app).post("/api/auth/login").send({ orgId: x.w.o.code, email: x.monaEmail, password: STRONG });
    expect([right.status, right.body.error.code, right.body.accessToken]).toEqual([403, "access_held", undefined]);
    // الـrefresh اللي كان مفتوح قبل الإيقاف اتقفل
    expect((await request(app).post("/api/auth/refresh").send({ refreshToken: before.refresh })).status).toBe(401);
    // مفيش حاجة اتمسحت
    expect(await prisma.submission.count()).toBe(before.subs);
    expect((await prisma.submission.findFirstOrThrow({ where: { id: sub.body.id } })).score!.toString()).toBe(before.grade);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: x.w.studentId["1"]! } })).status).toBe("active");
    // ولي الأمر والمعلم والإدارة شغالين، وولي الأمر يشوف درجات ابنه
    expect((await request(app).get(`/api/courses/${x.w.A}/my-grades`).set(auth(x.mona))).status).toBe(403);
    expect((await request(app).get(`/api/me/children/${x.w.studentId["1"]}/summary`).set(auth(dad))).status).toBe(200);
    expect((await request(app).get(`/api/courses/${x.w.A}/gradebook`).set(auth(t1))).status).toBe(200);
    // زميلة منى مش متأثرة
    const layla = await x.w.login(await x.w.emailOf("3"));
    expect((await request(app).get("/api/courses").set(auth(layla))).status).toBe(200);
    // الفك بيرجّع كل حاجة فورًا بنفس الجلسة
    await x.release();
    const again = await request(app).post("/api/auth/login").send({ orgId: x.w.o.code, email: x.monaEmail, password: STRONG });
    expect(again.status).toBe(200);
    expect((await request(app).get("/api/courses").set(auth(x.mona))).status).toBe(200);
    expect((await request(app).post(`/api/courses/quizzes/${q.body.id}/start`).set(auth(x.mona)).send({})).status).toBe(201);
  });

  it("إلغاء الميزة بيفك فورًا، والترتيب المقلوب (الفك قبل الإيقاف) مبيرجّعش إيقاف اتفكّ، وإيقاف قبل وصول الطالب معلّق", async () => {
    const x = await world();
    await toggle(x.w.o.token, true);
    await x.hold();
    expect((await request(app).get("/api/courses").set(auth(x.mona))).status).toBe(403);
    await toggle(x.w.o.token, false);
    expect((await request(app).get("/api/courses").set(auth(x.mona))).status).toBe(200);
    await toggle(x.w.o.token, true);
    expect((await request(app).get("/api/courses").set(auth(x.mona))).status).toBe(403); // الإيقاف النشط رجع
    await x.release();
    await x.hold(); // نفس الإيقاف بعد الفك: مبيرجعش
    expect((await request(app).get("/api/courses").set(auth(x.mona))).status).toBe(200);
    // فك وصل قبل إيقافه (ترتيب مقلوب)
    await x.release("h2"); await x.hold("h2");
    expect((await request(app).get("/api/courses").set(auth(x.mona))).status).toBe(200);
    expect((await prisma.accessHold.findFirstOrThrow({ where: { holdId: "h2" } })).status).toBe("released");
    // طالب لسه ما وصلش: معلّق
    await expect(x.ev("student.access_held", { studentId: "unknown", holdId: "h9", since: new Date().toISOString() })).rejects.toThrow("student_missing");
  });

  it("التفعيل لمدير المؤسسة بس، ومؤسسة تانية مبتتأثرش", async () => {
    const x = await world();
    const t1 = await x.w.login("t1@x.test");
    expect((await toggle(t1, true)).status).toBe(403);
    const other = await world();
    await toggle(other.w.o.token, true);
    await x.hold();
    expect((await request(app).get("/api/courses").set(auth(x.mona))).status).toBe(200); // مؤسسة x ما فعّلتش
    expect((await request(app).get("/api/admin/org").set(auth(x.w.o.token))).body.honorAccessHolds).toBe(false);
  });
});
