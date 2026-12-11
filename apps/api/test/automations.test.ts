import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { runAlerts, runAutomations, runWeeklyDigests } from "../src/services/automations";
import { app, auth } from "./helpers";
import { courseWorld } from "./course-helpers";

const day = 864e5;
const setSetting = (key: string, value: unknown) => prisma.platformSetting.upsert({ where: { key }, update: { value: value as any }, create: { key, value: value as any } });
// خميس 18:30 بتوقيت القاهرة (UTC+2 شتاءً)، 2026-12-10 كان خميس
const THU = new Date("2026-12-10T16:30:00Z");

async function setup() {
  const w = await courseWorld();
  const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), dad = await w.login("dad@x.test");
  const kid = w.studentId["1"]!;
  await request(app).post(`/api/me/children/${kid}/consent`).set(auth(dad)).send({ kind: "data_processing", granted: true });
  return { w, t1, mona, dad, kid, dadId: w.users["dad@x.test"]!.id };
}
const count = (userId: string, type: string) => prisma.notification.count({ where: { recipientId: userId, type } });

describe("الأتمتة: ملخص أسبوعي وتنبيهات", () => {
  it("مقفولة افتراضيًا: مفيش رسالة تتبعت من غير تفعيل من الإعدادات", async () => {
    const { w, t1, dadId } = await setup();
    await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title: "واجب", maxPoints: 10, publish: true, dueAt: new Date(+THU - day).toISOString() });
    expect(await runAutomations(THU)).toEqual({ digests: 0, alerts: 0, promotions: 0 });
    expect(await count(dadId, "digest.weekly")).toBe(0);
  });

  it("الملخص الأسبوعي: مرة واحدة في الأسبوع، في اليوم والساعة المضبوطين بتوقيت المؤسسة، وبموافقة ولي الأمر", async () => {
    const { w, t1, dadId } = await setup();
    await setSetting("digest.weeklyEnabled", true);
    await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title: "واجب", maxPoints: 10, publish: true, dueAt: new Date(+THU - day).toISOString() });
    // الأربعاء أو قبل الساعة 18 بتوقيت القاهرة: لا
    expect(await runWeeklyDigests(new Date("2026-12-09T16:30:00Z"))).toBe(0);
    expect(await runWeeklyDigests(new Date("2026-12-10T10:00:00Z"))).toBe(0);
    expect(await runWeeklyDigests(THU)).toBe(1);
    expect(await runWeeklyDigests(new Date(+THU + 3600e3))).toBe(0); // نفس الأسبوع: مفيش تكرار
    expect(await count(dadId, "digest.weekly")).toBe(1);
    const n = await prisma.notification.findFirstOrThrow({ where: { recipientId: dadId, type: "digest.weekly" } });
    expect(n.body).toContain("منى أحمد");
    expect(n.body).not.toContain("عمر"); // عمر من غير موافقة
    expect(await runWeeklyDigests(new Date(+THU + 7 * day))).toBe(1); // الأسبوع التالي
  });

  it("تنبيه الدرجة المنخفضة: تحت الحد بس، مرة واحدة، ولولي الأمر الموافق", async () => {
    const { w, t1, mona, dadId } = await setup();
    await setSetting("alerts.lowGradePercent", 50);
    const mk = async (title: string, score: number) => {
      const a = await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title, maxPoints: 10, publish: true });
      const s = await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(mona)).send({ text: "x" });
      await request(app).post(`/api/courses/submissions/${s.body.id}/grade`).set(auth(t1)).send({ score, returnToStudent: true });
    };
    await mk("ضعيف", 3); await mk("كويس", 9);
    const now = new Date();
    expect(await runAlerts(now)).toBe(1);
    expect(await runAlerts(now)).toBe(0);
    const n = await prisma.notification.findFirstOrThrow({ where: { recipientId: dadId, type: "alert.low_grade" } });
    expect(n.body).toContain("30%");
    expect(n.body).toContain("ضعيف");
  });

  it("تنبيه التسليم الفائت: اللي ما سلّمش بس", async () => {
    const { w, t1, mona, dadId } = await setup();
    await setSetting("alerts.missedDeadline", true);
    const a = await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title: "فات", maxPoints: 10, publish: true, dueAt: new Date(Date.now() - 5 * 3600e3).toISOString() });
    const b = await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title: "اتسلّم", maxPoints: 10, publish: true, dueAt: new Date(Date.now() - 5 * 3600e3).toISOString() });
    await request(app).post(`/api/courses/assignments/${b.body.id}/submit`).set(auth(mona)).send({ text: "x" });
    expect(a.status).toBe(201);
    // ليلى (طالبة تانية في الشعبة) ماعندهاش ولي أمر موافق، فمنى بس هي اللي ليها تنبيه
    expect(await runAlerts()).toBe(1);
    const n = await prisma.notification.findMany({ where: { recipientId: dadId, type: "alert.missed_deadline" } });
    expect(n).toHaveLength(1);
    expect(n[0]!.body).toContain("فات");
  });
});
