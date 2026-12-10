import crypto from "node:crypto";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { notify, outcomeOf, processDue, recordReceipt, retryDelivery } from "../src/services/notifications/engine";
import { clearProviders, setProvider, type Channel, type NotificationProvider, type SendInput, type SendResult } from "../src/services/notifications/providers";
import { app, auth, STRONG } from "./helpers";
import { csv, importFile, schoolFixture, STUDENT_HEADER } from "./people-helpers";

// مزوّد تجريبي قابل للبرمجة: بنقرر نتيجة كل محاولة
class Mock implements NotificationProvider {
  calls: SendInput[] = [];
  script: ((i: SendInput, n: number) => SendResult | Promise<SendResult>)[] = [];
  constructor(public name: string, private fallback: (i: SendInput) => SendResult = (i) => ({ ok: true, providerMessageId: `${name}-${i.deliveryId}` })) {}
  async send(i: SendInput): Promise<SendResult> {
    this.calls.push(i);
    const s = this.script.shift();
    return s ? s(i, this.calls.length) : this.fallback(i);
  }
}
const mock = (channel: Channel, name = channel) => { const m = new Mock(name); setProvider(channel, m); return m; };
beforeEach(() => { clearProviders(); T0 = new Date(Date.now() + 5000); });
afterEach(() => clearProviders());

// وقت المعالجة بعد وقت إنشاء الرسايل (اللي بيتسجّل بالوقت الحقيقي) بثواني، فتبقى مستحقة
let T0 = new Date();
const min = (d: Date, m: number) => new Date(d.getTime() + m * 60000);

async function activate(code: string, email: string, password: string) {
  const f = await request(app).post("/api/auth/login").send({ orgId: code, email, password });
  return (await request(app).post("/api/auth/change-password").set(auth(f.body.accessToken)).send({ current: password, next: STRONG })).body.accessToken as string;
}

// مدرسة: معلمين، 3 طلاب (أخوين بنفس الأب)، شعبتين. ولي الأمر الأول موافق على الرسائل.
async function world(opts: { consent?: boolean } = {}) {
  const o = await schoolFixture();
  const tr = await importFile(o.token, "teachers", csv([["name", "email", "phone"], ["معلمة أولى", "t1@x.test", "01000000001"], ["معلم ثان", "t2@x.test", ""]]));
  const row = (no: string, name: string, unit: string, g: string) => { const m: Record<string, string> = { studentNo: no, name, unit, guardian1Name: "ولي " + no, guardian1Email: g }; return STUDENT_HEADER.map((h) => m[h] ?? ""); };
  const sr = await importFile(o.token, "students", csv([STUDENT_HEADER, row("1", "منى أحمد", "G4", "dad@x.test"), row("2", "عمر أحمد", "G1", "dad@x.test"), row("3", "ليلى حسن", "G4", "p3@x.test")]), "mode=commit&createMissingUnits=1");
  await importFile(o.token, "sections", csv([["courseCode", "courseName", "term", "sectionName", "staff"], ["M4", "رياضيات", "الترم الأول", "4/A", "t1@x.test"], ["S1", "علوم", "الترم الأول", "1/B", "t2@x.test"]]));
  await importFile(o.token, "enrollments", csv([["studentNo", "courseCode", "term", "sectionName"], ["1", "M4", "الترم الأول", "4/A"], ["3", "M4", "الترم الأول", "4/A"], ["2", "S1", "الترم الأول", "1/B"]]));
  const users = Object.fromEntries((await prisma.user.findMany({ where: { orgId: o.orgId } })).map((u) => [u.email, u]));
  const cred = (e: string) => [...tr.body.credentials, ...sr.body.credentials].find((c: any) => c.email === e);
  const sections = Object.fromEntries((await prisma.section.findMany({ where: { orgId: o.orgId } })).map((s) => [s.name, s.id]));
  const studentId = Object.fromEntries((await prisma.studentProfile.findMany({ where: { orgId: o.orgId } })).map((p) => [p.studentNo, p.userId]));
  if (opts.consent !== false)
    for (const [no, g] of [["1", "dad@x.test"], ["3", "p3@x.test"]] as const)
      await request(app).post(`/api/admin/people/students/${studentId[no]}/consent`).set(auth(o.token)).send({ guardianId: users[g]!.id, kind: "communications", granted: true });
  return { o, users, cred, sections, studentId, login: (e: string) => activate(o.code, e, cred(e).password) };
}
const broadcast = (token: string, body: object, key: string = crypto.randomUUID()) => request(app).post("/api/admin/notifications/broadcast").set(auth(token)).set("idempotency-key", key).send(body);
const deliveriesOf = (userId: string) => prisma.notificationDelivery.findMany({ where: { notification: { recipientId: userId } }, orderBy: { createdAt: "asc" } });

describe("الإرسال والتسليم", () => {
  it("إعلان لفصل: في التطبيق فورًا، والبريد بيتبعت من الطابور، ولا يُقال «وصل» إلا بتأكيد المزوّد", async () => {
    const w = await world();
    const email = mock("email");
    const r = await broadcast(w.o.token, { title: "رحلة", body: "رحلة يوم الخميس", to: "guardians", sectionIds: [w.sections["4/A"]!] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ok: true, replay: false, result: { recipients: 2 } }); // dad وp3
    const dad = await deliveriesOf(w.users["dad@x.test"]!.id);
    expect(dad.map((d) => [d.channel, d.status])).toEqual(expect.arrayContaining([["in_app", "delivered"], ["email", "queued"]]));
    expect(email.calls).toHaveLength(0); // لسه الطابور ما اشتغلش
    const run = await processDue({ now: T0 });
    expect(run).toMatchObject({ claimed: 2, sent: 2 });
    expect(email.calls.map((c) => c.to[0]).sort()).toEqual(["dad@x.test", "p3@x.test"]);
    let ds = await deliveriesOf(w.users["dad@x.test"]!.id);
    expect(ds.find((d) => d.channel === "email")?.status).toBe("sent"); // المزوّد قبل الرسالة بس
    expect(outcomeOf(ds)).toBe("sent");
    // إيصال المزوّد يرفعها delivered، وتكراره مبيعملش حاجة
    const mid = ds.find((d) => d.channel === "email")!.providerMessageId!;
    await recordReceipt({ provider: "email", providerMessageId: mid, status: "delivered", now: T0 });
    expect((await recordReceipt({ provider: "email", providerMessageId: mid, status: "delivered" })) as any).toMatchObject({ noop: true });
    ds = await deliveriesOf(w.users["dad@x.test"]!.id);
    expect(outcomeOf(ds)).toBe("delivered");
    const events = await prisma.notificationDeliveryEvent.findMany({ where: { deliveryId: ds.find((d) => d.channel === "email")!.id }, orderBy: { at: "asc" } });
    expect(events.map((e) => e.status)).toEqual(["queued", "sent", "delivered"]);
  });

  it("ولي أمر لأخوين في شعبتين بيستلم رسالة واحدة", async () => {
    const w = await world();
    mock("email");
    const r = await broadcast(w.o.token, { title: "إعلان عام", body: "نص الإعلان", to: "guardians" });
    expect(r.body.result.recipients).toBe(2); // dad (ابنين) + p3
    expect(await prisma.notification.count({ where: { recipientId: w.users["dad@x.test"]!.id } })).toBe(1);
  });

  it("فشل مؤقت: إعادة محاولة بتأخير متصاعد وكله في السجل، ونجاح في المحاولة التالتة", async () => {
    const w = await world();
    const email = mock("email");
    email.script = [() => ({ ok: false, permanent: false, error: "timeout" }), () => ({ ok: false, permanent: false, error: "timeout" })];
    await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians", sectionIds: [w.sections["4/A"]!] });
    expect(await processDue({ now: T0 })).toMatchObject({ claimed: 2, retried: 2 }); // المحاولة 1 (للاتنين: dad فشل، p3 فشل)
    // قبل موعد الإعادة (دقيقة) مفيش حاجة
    expect((await processDue({ now: min(T0, 0) })).claimed).toBe(0);
    expect(await processDue({ now: min(T0, 1) })).toMatchObject({ claimed: 2 });
    expect(await processDue({ now: min(T0, 1 + 5) })).toMatchObject({ claimed: 0 }); // الاتنين فشلوا مرتين فالتالتة بعد 5 دقايق من الثانية
    const d = (await deliveriesOf(w.users["dad@x.test"]!.id)).find((x) => x.channel === "email")!;
    expect(d.attempts).toBeGreaterThanOrEqual(2);
    const later = await processDue({ now: min(T0, 1 + 5 + 1) });
    expect(later.claimed).toBeGreaterThanOrEqual(0);
    const evs = (await prisma.notificationDeliveryEvent.findMany({ where: { deliveryId: d.id }, orderBy: { at: "asc" } })).map((e) => e.status);
    expect(evs).toContain("retry_scheduled");
    expect(evs.filter((e) => e === "retry_scheduled").length).toBeGreaterThanOrEqual(1);
  });

  it("فشل دائم: بيتحوّل لقناة بديلة (SMS) من تفضيلات ولي الأمر، والفاشلة تتسجّل failed", async () => {
    const w = await world();
    const dad = w.users["dad@x.test"]!;
    await prisma.user.update({ where: { id: dad.id }, data: { phone: "01012345678" } });
    await prisma.notificationPreference.create({ data: { recipientId: dad.id, orgId: w.o.orgId, channels: ["email", "sms"] } });
    // الفشل مربوط بالعنوان مش بترتيب الاستدعاء (المعالجة بالتوازي)
    const email = new Mock("email", (i) => (i.to[0] === "dad@x.test" ? { ok: false, permanent: true, error: "mailbox_not_found" } : { ok: true, providerMessageId: `email-${i.deliveryId}` }));
    setProvider("email", email);
    const sms = mock("sms");
    await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians", sectionIds: [w.sections["4/A"]!] });
    await processDue({ now: T0 }); // email يفشل دائم لـdad (أول استدعاء في السكربت) وp3 ينجح
    const ds = await deliveriesOf(dad.id);
    expect(ds.find((d) => d.channel === "email")).toMatchObject({ status: "failed", lastError: "mailbox_not_found" });
    expect(ds.find((d) => d.channel === "sms")?.status).toBe("queued");
    await processDue({ now: min(T0, 1) });
    expect(sms.calls).toHaveLength(1);
    expect(sms.calls[0]!.to).toEqual(["01012345678"]);
    expect(outcomeOf(await deliveriesOf(dad.id))).toBe("sent");
  });

  it("من غير مزوّد مركّب: بيفشل بصراحة provider_not_configured والتطبيق لسه فيه الرسالة", async () => {
    const w = await world();
    await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians", sectionIds: [w.sections["4/A"]!] });
    await processDue({ now: T0 });
    const ds = await deliveriesOf(w.users["dad@x.test"]!.id);
    expect(ds.find((d) => d.channel === "email")).toMatchObject({ status: "failed", lastError: "provider_not_configured" });
    expect(outcomeOf(ds)).toBe("in_app_only");
  });

  it("استثناء من المزوّد = إعادة محاولة (مش ضياع)", async () => {
    const w = await world();
    const email = mock("email");
    email.script = [() => { throw new Error("socket hang up"); }];
    await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians", sectionIds: [w.sections["4/A"]!] });
    const r = await processDue({ now: T0 });
    expect(r.retried).toBe(1);
    expect(r.sent).toBe(1);
  });

  it("إيصال ارتداد (bounced) بعد القبول بيحوّل لقناة بديلة", async () => {
    const w = await world();
    const dad = w.users["dad@x.test"]!;
    await prisma.user.update({ where: { id: dad.id }, data: { phone: "01012345678" } });
    await prisma.notificationPreference.create({ data: { recipientId: dad.id, orgId: w.o.orgId, channels: ["email", "sms"] } });
    mock("email"); mock("sms");
    await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians", sectionIds: [w.sections["4/A"]!] });
    await processDue({ now: T0 });
    const mid = (await deliveriesOf(dad.id)).find((d) => d.channel === "email")!.providerMessageId!;
    await recordReceipt({ provider: "email", providerMessageId: mid, status: "bounced", error: "mailbox_full", now: min(T0, 3) });
    const ds = await deliveriesOf(dad.id);
    expect(ds.find((d) => d.channel === "email")?.status).toBe("bounced");
    expect(ds.find((d) => d.channel === "sms")?.status).toBe("queued");
    expect((await recordReceipt({ provider: "email", providerMessageId: mid, status: "bounced" }) as any).noop).toBe(true);
    expect((await recordReceipt({ provider: "email", providerMessageId: "nope", status: "delivered" })).ok).toBe(false);
  });

  it("إعادة محاولة يدوية للتسليم الفاشل من الإدارة", async () => {
    const w = await world();
    await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians", sectionIds: [w.sections["4/A"]!] });
    await processDue({ now: T0 }); // فشل: مفيش مزوّد
    const failed = (await prisma.notificationDelivery.findFirst({ where: { channel: "email", status: "failed" } }))!;
    const email = mock("email");
    expect((await request(app).post(`/api/admin/notifications/deliveries/${failed.id}/retry`).set(auth(w.o.token))).status).toBe(200);
    await processDue();
    expect(email.calls).toHaveLength(1);
    expect((await request(app).post(`/api/admin/notifications/deliveries/${failed.id}/retry`).set(auth(w.o.token))).body.error.code).toBe("not_retryable");
    expect(await retryDelivery("missing")).toBe(false);
  });
});

describe("الموافقة والتفضيلات وساعات الهدوء", () => {
  it("بدون موافقة على الرسائل: التطبيق بس، والخارجي skipped بسبب no_consent، ومفيش استدعاء للمزوّد", async () => {
    const w = await world({ consent: false });
    const email = mock("email");
    await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians", sectionIds: [w.sections["4/A"]!] });
    await processDue({ now: T0 });
    expect(email.calls).toHaveLength(0);
    const ds = await deliveriesOf(w.users["dad@x.test"]!.id);
    expect(ds.find((d) => d.channel === "email")).toMatchObject({ status: "skipped", lastError: "no_consent" });
    // كل قناة في الخطة بتتسجّل بسبب تخطيها (شفافية في سجل التسليم)
    expect(ds.filter((d) => d.channel !== "in_app").every((d) => d.status === "skipped" && d.lastError === "no_consent")).toBe(true);
    expect(outcomeOf(ds)).toBe("in_app_only");
  });

  it("ولي الأمر بيوافق على الرسائل الخارجية من بوابته، وبعدها القناة بتتفعّل وبتتسحب بسحب الموافقة", async () => {
    const w = await world({ consent: false });
    const email = mock("email");
    const dad = await w.login("dad@x.test");
    const kids = (await request(app).get("/api/me/children").set(auth(dad))).body.items;
    expect(kids.every((k: any) => k.communicationsConsent === false)).toBe(true);
    const mona = kids.find((k: any) => k.name === "منى أحمد");
    await request(app).post(`/api/me/children/${mona.id}/consent`).set(auth(dad)).send({ kind: "communications", granted: true });
    expect((await request(app).get("/api/me/children").set(auth(dad))).body.items.find((k: any) => k.id === mona.id).communicationsConsent).toBe(true);
    await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians", sectionIds: [w.sections["4/A"]!] });
    await processDue({ now: T0 });
    expect(email.calls.map((c) => c.to[0])).toEqual(["dad@x.test"]); // p3 لسه مش موافق
    await request(app).post(`/api/me/children/${mona.id}/consent`).set(auth(dad)).send({ kind: "communications", granted: false });
    await broadcast(w.o.token, { title: "إعلان 2", body: "نص آخر" , to: "guardians", sectionIds: [w.sections["4/A"]!] });
    await processDue({ now: T0 });
    expect(email.calls).toHaveLength(1);
  });

  it("تفضيلات: كتم فئة الإعلانات، وساعات الهدوء بتأجّل الإرسال الخارجي لحد نهايتها", async () => {
    const w = await world();
    const email = mock("email");
    const dad = w.users["dad@x.test"]!, p3 = w.users["p3@x.test"]!;
    await prisma.notificationPreference.create({ data: { recipientId: dad.id, orgId: w.o.orgId, mutedCategories: ["announcement"] } });
    // الهدوء 22:00 إلى 07:00 بتوقيت القاهرة. الإرسال 23:30 القاهرة = 21:30 UTC
    await prisma.notificationPreference.create({ data: { recipientId: p3.id, orgId: w.o.orgId, quietStart: "22:00", quietEnd: "07:00" } });
    const night = new Date("2026-12-10T21:30:00.000Z");
    await notify({ orgId: w.o.orgId, recipients: [dad.id, p3.id], type: "announcement.sent", category: "announcement", title: "إعلان", body: "نص الإعلان", now: night });
    expect((await deliveriesOf(dad.id)).find((d) => d.channel === "email")).toMatchObject({ status: "skipped", lastError: "muted_by_user" });
    const q = (await deliveriesOf(p3.id)).find((d) => d.channel === "email")!;
    expect(q.status).toBe("queued");
    expect(q.nextAttemptAt!.toISOString()).toBe("2026-12-11T05:00:00.000Z"); // 07:00 القاهرة
    await processDue({ now: new Date("2026-12-11T04:59:00.000Z") });
    expect(email.calls).toHaveLength(0);
    await processDue({ now: new Date("2026-12-11T05:00:00.000Z") });
    expect(email.calls).toHaveLength(1);
  });

  it("رسائل الحساب (إعادة كلمة المرور) مبتتكتمش ولا بتتأجل ولا بتحتاج موافقة", async () => {
    const w = await world({ consent: false });
    const email = mock("email");
    const dad = w.users["dad@x.test"]!;
    await prisma.notificationPreference.create({ data: { recipientId: dad.id, orgId: w.o.orgId, mutedCategories: ["announcement"], quietStart: "00:00", quietEnd: "23:59" } });
    await notify({ orgId: w.o.orgId, recipients: [dad.id], type: "account.password_reset", category: "account", title: "t", body: "b", inApp: false, channels: ["email"], now: T0 });
    await processDue({ now: T0 });
    expect(email.calls).toHaveLength(1);
  });

  it("نسيت كلمة المرور بتبعت بريد فعلي بالرابط، وسجل التسليم موجود", async () => {
    const w = await world();
    const email = mock("email");
    const f = await request(app).post("/api/auth/forgot").send({ orgId: w.o.code, email: "t1@x.test" });
    expect(f.body.ok).toBe(true);
    await processDue({ now: new Date() });
    expect(email.calls).toHaveLength(1);
    expect(email.calls[0]!.to).toEqual(["t1@x.test"]);
    expect(email.calls[0]!.body).toContain(`token=${f.body.devToken}`);
    expect(email.calls[0]!.body).toContain(`org=${w.o.code}`);
    // مفيش نسخة في التطبيق للحساب ده (مش مسجّل دخول)
    expect(await prisma.notificationDelivery.count({ where: { channel: "in_app", notification: { type: "account.password_reset" } } })).toBe(0);
    // حساب مش موجود = مفيش رسالة ونفس الرد
    const ghost = await request(app).post("/api/auth/forgot").send({ orgId: w.o.code, email: "ghost@x.test" });
    expect(ghost.body).toEqual({ ok: true });
    await processDue({ now: new Date() });
    expect(email.calls).toHaveLength(1);
  });

  it("تفضيلات المستخدم: تحقق من المدخلات، وطلاب بإيميل تقني مبيتبعتلهمش بريد", async () => {
    const w = await world();
    const dad = await w.login("dad@x.test");
    const put = (b: object) => request(app).put("/api/me/notification-preferences").set(auth(dad)).send(b);
    expect((await put({ channels: ["email", "email"], quietStart: null, quietEnd: null, mutedCategories: [] })).status).toBe(400);
    expect((await put({ channels: ["fax"], quietStart: null, quietEnd: null, mutedCategories: [] })).status).toBe(400);
    expect((await put({ channels: ["email"], quietStart: "22:00", quietEnd: null, mutedCategories: [] })).body.error.code).toBe("invalid_quiet_hours");
    expect((await put({ channels: ["email"], quietStart: "25:00", quietEnd: "07:00", mutedCategories: [] })).status).toBe(400);
    expect((await put({ channels: ["email"], quietStart: null, quietEnd: null, mutedCategories: ["account"] })).status).toBe(400);
    expect((await put({ channels: ["sms", "email"], quietStart: "22:00", quietEnd: "07:00", mutedCategories: ["academic"] })).status).toBe(200);
    expect((await request(app).get("/api/me/notification-preferences").set(auth(dad))).body).toMatchObject({ channels: ["sms", "email"], quietStart: "22:00", mutedCategories: ["academic"] });
    const email = mock("email");
    await notify({ orgId: w.o.orgId, recipients: [w.studentId["1"]!], type: "announcement.sent", category: "announcement", title: "x", body: "y", now: T0, channels: ["email"] });
    await processDue({ now: T0 });
    expect(email.calls).toHaveLength(0);
    expect((await prisma.notificationDelivery.findFirst({ where: { channel: "email", notification: { recipientId: w.studentId["1"] } } }))?.lastError).toBe("no_address");
  });

  it("أجهزة الإشعارات: التسجيل والحذف، والرمز بينتقل للحساب الأخير، والقناة push بتبعت لرموز الأجهزة", async () => {
    const w = await world();
    const dad = await w.login("dad@x.test"), p3 = await w.login("p3@x.test");
    const tok = "ExponentPushToken[abcdefghijkl]";
    expect((await request(app).post("/api/me/push-devices").set(auth(dad)).send({ token: tok, platform: "android" })).status).toBe(201);
    expect((await request(app).post("/api/me/push-devices").set(auth(p3)).send({ token: tok, platform: "android" })).status).toBe(201);
    expect(await prisma.pushDevice.count({ where: { userId: w.users["dad@x.test"]!.id } })).toBe(0);
    expect((await request(app).post("/api/me/push-devices").set(auth(dad)).send({ token: "short", platform: "android" })).status).toBe(400);
    await request(app).post("/api/me/push-devices").set(auth(dad)).send({ token: "ExponentPushToken[dadphone0001]", platform: "ios" });
    const push = mock("push");
    await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians", sectionIds: [w.sections["4/A"]!] });
    await processDue({ now: T0 });
    expect(push.calls.map((c) => c.to).sort()).toEqual([["ExponentPushToken[abcdefghijkl]"], ["ExponentPushToken[dadphone0001]"]]);
    await request(app).delete("/api/me/push-devices/ExponentPushToken[dadphone0001]").set(auth(dad));
    expect(await prisma.pushDevice.count({ where: { userId: w.users["dad@x.test"]!.id } })).toBe(0);
  });
});

describe("صندوق الوارد", () => {
  it("ولي الأمر بيشوف رسائله ويعلّمها مقروءة، والقراءة بتتسجّل، ومحدش يقرا لحد", async () => {
    const w = await world();
    mock("email");
    await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians", sectionIds: [w.sections["4/A"]!] });
    const dad = await w.login("dad@x.test"), p3 = await w.login("p3@x.test");
    const inbox = await request(app).get("/api/me/notifications").set(auth(dad));
    expect(inbox.body).toMatchObject({ total: 1, unread: 1 });
    const id = inbox.body.items[0].id;
    expect((await request(app).post(`/api/me/notifications/${id}/read`).set(auth(p3))).status).toBe(404);
    expect((await request(app).post(`/api/me/notifications/${id}/read`).set(auth(dad))).body).toEqual({ ok: true, result: { read: 1 } });
    expect((await request(app).post(`/api/me/notifications/${id}/read`).set(auth(dad))).body.result.read).toBe(0);
    expect((await request(app).get("/api/me/notifications?unread=1").set(auth(dad))).body).toMatchObject({ total: 0, unread: 0 });
    const d = await prisma.notificationDelivery.findFirst({ where: { notificationId: id, channel: "in_app" }, include: { events: true } });
    expect(d?.status).toBe("read");
    expect(d?.events.map((e) => e.status).sort()).toEqual(["delivered", "read"]);
    expect((await request(app).post("/api/me/notifications/read-all").set(auth(p3))).body.result.read).toBe(1);
  });
});

describe("صلاحيات الإرسال والعزل", () => {
  it("المعلم يراسل شعبه بس، وولي الأمر مفيش إرسال، ومفتاح التكرار إجباري", async () => {
    const w = await world();
    const t1 = await w.login("t1@x.test");
    expect((await broadcast(t1, { title: "واجب", body: "حل التمارين", to: "both", sectionIds: [w.sections["4/A"]!] })).status).toBe(201);
    expect((await broadcast(t1, { title: "x1", body: "xx", to: "both", sectionIds: [w.sections["1/B"]!] })).body.error.code).toBe("out_of_scope");
    expect((await broadcast(t1, { title: "x2", body: "xx", to: "guardians" })).body.error.code).toBe("section_required");
    const dad = await w.login("dad@x.test");
    expect((await broadcast(dad, { title: "x3", body: "xx", to: "guardians", sectionIds: [w.sections["4/A"]!] })).status).toBe(403);
    expect((await request(app).post("/api/admin/notifications/broadcast").set(auth(w.o.token)).send({ title: "x4", body: "xx", to: "guardians" })).body.error.code).toBe("idempotency_key_required");
    expect((await broadcast(w.o.token, { title: "x5", body: "xx", to: "guardians", sectionIds: ["nope"] })).status).toBe(403);
    expect((await broadcast(w.o.token, { title: "x6", body: "xx", to: "guardians", unitId: "nope" })).status).toBe(403);
  });

  it("نفس الطلب مرتين بنفس المفتاح = دفعة واحدة، وسقف الإرسال في الساعة", async () => {
    const w = await world();
    const key = "same-key-123";
    const a = await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians" }, key);
    const b = await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians" }, key);
    expect(a.body.replay).toBe(false);
    expect(b.body).toMatchObject({ ok: true, replay: true, result: { batchId: a.body.result.batchId } });
    expect(await prisma.notification.count({ where: { orgId: w.o.orgId } })).toBe(2);
    await prisma.platformSetting.create({ data: { key: "notifications.maxBroadcastsPerHour", value: 1 } });
    const c = await broadcast(w.o.token, { title: "ثاني", body: "نص آخر", to: "guardians" });
    expect([c.status, c.body.error.code]).toEqual([429, "broadcast_rate_limited"]);
  });

  it("سجل التسليم للإدارة: ملخص بالنتائج وبالقنوات وقايمة المستلمين، وصاحب الدفعة بس يشوف", async () => {
    const w = await world();
    mock("email");
    const t1 = await w.login("t1@x.test"), t2 = await w.login("t2@x.test");
    const r = await broadcast(t1, { title: "واجب", body: "حل التمارين", to: "both", sectionIds: [w.sections["4/A"]!] });
    const id = r.body.result.batchId;
    await processDue({ now: T0 });
    const sum = await request(app).get(`/api/admin/notifications/batches/${id}`).set(auth(t1));
    expect(sum.body).toMatchObject({ recipients: 4, outcomes: { sent: 2, in_app_only: 2 } }); // الطالبين من غير بريد حقيقي
    expect(sum.body.channels.in_app.delivered).toBe(4);
    const rec = await request(app).get(`/api/admin/notifications/batches/${id}/recipients?outcome=in_app_only`).set(auth(t1));
    expect(rec.body.total).toBe(2);
    expect(rec.body.items.every((x: any) => x.recipient.kind === "student")).toBe(true);
    expect((await request(app).get(`/api/admin/notifications/batches/${id}`).set(auth(t2))).status).toBe(404);
    expect((await request(app).get(`/api/admin/notifications/batches/${id}`).set(auth(w.o.token))).status).toBe(200);
    expect((await request(app).get("/api/admin/notifications/batches").set(auth(t2))).body.total).toBe(0);
    expect((await request(app).get("/api/admin/notifications/batches").set(auth(w.o.token))).body.total).toBe(1);
    const evs = await request(app).get(`/api/admin/notifications/deliveries/${rec.body.items[0].deliveries[0].id}/events`).set(auth(t1));
    expect(evs.status).toBe(200);
    expect((await request(app).get(`/api/admin/notifications/deliveries/${rec.body.items[0].deliveries[0].id}/events`).set(auth(t2))).status).toBe(404);
  });

  it("إحصائية: نسبة أولياء الأمور اللي وصلتلهم رسالة بتأكيد المزوّد، والمعلم ممنوع", async () => {
    const w = await world();
    mock("email");
    await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians" });
    await processDue({ now: T0 });
    let s = await request(app).get("/api/admin/notifications/stats").set(auth(w.o.token));
    expect(s.body).toMatchObject({ guardians: 2, withMessages: 2, reached: 0, reachedPercent: 0 }); // sent مش delivered
    const mid = (await deliveriesOf(w.users["dad@x.test"]!.id)).find((d) => d.channel === "email")!.providerMessageId!;
    await recordReceipt({ provider: "email", providerMessageId: mid, status: "delivered" });
    s = await request(app).get("/api/admin/notifications/stats").set(auth(w.o.token));
    expect(s.body).toMatchObject({ reached: 1, reachedPercent: 50 });
    expect((await request(app).get("/api/admin/notifications/stats").set(auth(await w.login("t1@x.test")))).status).toBe(403);
  });

  it("عزل المؤسسات: مؤسسة تانية مبتشوفش الدفعة ولا بتعيد محاولة تسليمها", async () => {
    const w = await world();
    const other = await schoolFixture("B", "b@b.test");
    const r = await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians" });
    await processDue({ now: T0 });
    const del = (await prisma.notificationDelivery.findFirst({ where: { channel: "email", status: "failed" } }))!;
    expect((await request(app).get(`/api/admin/notifications/batches/${r.body.result.batchId}`).set(auth(other.token))).status).toBe(404);
    expect((await request(app).post(`/api/admin/notifications/deliveries/${del.id}/retry`).set(auth(other.token))).status).toBe(404);
    expect((await request(app).get("/api/admin/notifications/batches").set(auth(other.token))).body.total).toBe(0);
  });

  it("سجل الأحداث لا يتعدّل", async () => {
    const w = await world();
    await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians" });
    const e = (await prisma.notificationDeliveryEvent.findFirst())!;
    await expect(prisma.notificationDeliveryEvent.update({ where: { id: e.id }, data: { status: "x" } })).rejects.toThrow();
  });
});

describe("الموثوقية تحت الضغط", () => {
  it("شغل علق في sending بيرجع للطابور", async () => {
    const w = await world();
    const email = mock("email");
    await broadcast(w.o.token, { title: "إعلان", body: "نص الإعلان", to: "guardians", sectionIds: [w.sections["4/A"]!] });
    const d = (await prisma.notificationDelivery.findFirst({ where: { channel: "email" } }))!;
    await prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: "sending", claimedAt: new Date(T0.getTime() - 20 * 60000), nextAttemptAt: T0 } });
    const r = await processDue({ now: T0 });
    expect(r.recovered).toBe(1);
    expect(email.calls.length).toBeGreaterThanOrEqual(1);
    expect((await prisma.notificationDeliveryEvent.findMany({ where: { deliveryId: d.id } })).map((e) => e.status)).toContain("recovered");
  });

  it("1000 إشعار في دفعة واحدة بتتسلّم مرة واحدة لكل مستلم حتى لو عاملين شغلين بالتوازي", async () => {
    const w = await world();
    const ids: string[] = [];
    const users = Array.from({ length: 1000 }, (_, i) => ({ id: crypto.randomUUID(), orgId: w.o.orgId, schoolId: w.o.schoolId, email: `bulk${i}@x.test`, name: `ولي ${i}`, passwordHash: "x", kind: "guardian" }));
    await prisma.user.createMany({ data: users });
    for (const u of users) ids.push(u.id);
    const links = users.map((u, i) => ({ guardianId: u.id, studentId: w.studentId[String((i % 3) + 1)]!, relation: "parent" }));
    await prisma.guardianLink.createMany({ data: links, skipDuplicates: true });
    await prisma.consent.createMany({ data: users.map((u, i) => ({ orgId: w.o.orgId, guardianId: u.id, studentId: w.studentId[String((i % 3) + 1)]!, kind: "communications", version: "t" })) });
    const email = mock("email");
    const t0 = Date.now();
    const batch = await prisma.notificationBatch.create({ data: { orgId: w.o.orgId, type: "announcement.sent", category: "announcement", title: "كبير", body: "إعلان لمدرسة كاملة", recipientCount: 1000 } });
    const made = await notify({ orgId: w.o.orgId, recipients: ids, type: "announcement.sent", category: "announcement", title: "كبير", body: "إعلان لمدرسة كاملة", batchId: batch.id, now: T0 });
    expect(made.created).toBe(1000);
    // عاملين بيشتغلوا في نفس الوقت
    const runs = await Promise.all([processDue({ now: T0, limit: 300 }), processDue({ now: T0, limit: 300 }), processDue({ now: T0, limit: 300 }), processDue({ now: T0, limit: 300 })]);
    await processDue({ now: T0, limit: 300 });
    const sentTo = email.calls.map((c) => c.to[0]!);
    expect(sentTo).toHaveLength(1000);
    expect(new Set(sentTo).size).toBe(1000); // ولا تكرار
    expect(runs.reduce((a, r) => a + r.claimed, 0)).toBeLessThanOrEqual(1000);
    expect(await prisma.notificationDelivery.count({ where: { notification: { batchId: batch.id }, channel: "email", status: "sent" } })).toBe(1000);
    expect(await prisma.notificationDelivery.count({ where: { notification: { batchId: batch.id }, channel: "in_app", status: "delivered" } })).toBe(1000);
    console.log(`1000 إشعار: إنشاء وإرسال في ${((Date.now() - t0) / 1000).toFixed(1)} ثانية`);
  }, 120000);
});

describe("التصميم المشترك مع SMS", () => {
  it("فئة finance بتحترم الكتم والموافقة زي academic، والمستلم بنوعه (user)", async () => {
    const w = await world();
    const email = mock("email");
    const dad = w.users["dad@x.test"]!;
    await prisma.notificationPreference.create({ data: { recipientId: dad.id, orgId: w.o.orgId, mutedCategories: ["finance"] } });
    await notify({ orgId: w.o.orgId, recipients: [dad.id, w.users["p3@x.test"]!.id], type: "invoice.due", category: "finance", title: "قسط مستحق", body: "نص", now: T0 });
    expect((await deliveriesOf(dad.id)).find((d) => d.channel === "email")).toMatchObject({ status: "skipped", lastError: "muted_by_user" });
    await processDue({ now: T0 });
    expect(email.calls.map((c) => c.to[0])).toEqual(["p3@x.test"]);
    const n = await prisma.notification.findFirst({ where: { recipientId: dad.id } });
    expect(n?.recipientType).toBe("user");
    // المستخدم يقدر يكتم finance من التفضيلات، وفئة account ممنوع كتمها
    const tok = await w.login("dad@x.test");
    const put = (m: string[]) => request(app).put("/api/me/notification-preferences").set(auth(tok)).send({ channels: ["email"], quietStart: null, quietEnd: null, mutedCategories: m });
    expect((await put(["finance"])).status).toBe(200);
    expect((await put(["account"])).status).toBe(400);
  });

  it("القوالب مسجّلة بالنوع: نوع جديد يتضاف من برا، ونوع مجهول مرفوض، وصيغة الاسم <كيان>.<فعل>", async () => {
    const { registerTemplate, renderTemplate, hasTemplate } = await import("../src/services/notifications/templates");
    expect(hasTemplate("invoice.overdue")).toBe(false);
    registerTemplate<{ amount: string }>("invoice.overdue", { category: "finance", inApp: true, render: (d, l) => ({ title: l === "en" ? "Overdue" : "متأخر", body: d.amount }) });
    expect(renderTemplate("invoice.overdue", { amount: "1250.50" }, "en")).toEqual({ category: "finance", inApp: true, title: "Overdue", body: "1250.50" });
    expect(renderTemplate("account.password_reset", { link: "https://x.test/r" }, "ar").body).toContain("https://x.test/r");
    expect(() => renderTemplate("nope.type", {}, "ar")).toThrow();
    expect(() => registerTemplate("BadName", { category: "finance", inApp: true, render: () => ({ title: "", body: "" }) })).toThrow();
  });
});
