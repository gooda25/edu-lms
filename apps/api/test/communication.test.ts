import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth } from "./helpers";
import { courseWorld } from "./course-helpers";

const post = (tok: string, path: string, body: object = {}) => request(app).post(path).set(auth(tok)).send(body);

describe("إعلانات المقرر", () => {
  it("المعلم ينشر إعلان، الطلاب وأولياء الأمور يستلموا إشعار، الكل يقراه، والطالب مبيعلنش، والمثبّت يطلع الأول", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), omar = await w.login(await w.emailOf("2"));
    expect((await post(t1, `/api/courses/${w.A}/announcements`, { title: "رحلة", body: "رحلة يوم الخميس" })).status).toBe(201);
    await post(t1, `/api/courses/${w.A}/announcements`, { title: "مهم", body: "لا دراسة الأحد", pinned: true, notify: false });
    const list = (await request(app).get(`/api/courses/${w.A}/announcements`).set(auth(mona))).body;
    expect(list.items.map((a: any) => a.title)).toEqual(["مهم", "رحلة"]);
    expect(await prisma.notification.count({ where: { type: "announcement.sent", recipient: { email: "dad@x.test" } } })).toBe(1); // الإعلان المُرسل بس
    expect(await prisma.notification.count({ where: { type: "announcement.sent", recipient: { email: await w.emailOf("2") } } })).toBe(0); // عمر مش في الشعبة
    expect((await post(mona, `/api/courses/${w.A}/announcements`, { title: "x1", body: "xx" })).status).toBe(403);
    expect((await request(app).get(`/api/courses/${w.A}/announcements`).set(auth(omar))).status).toBe(404);
    expect((await request(app).delete(`/api/courses/announcements/${list.items[0].id}`).set(auth(mona))).status).toBe(403);
    expect((await request(app).delete(`/api/courses/announcements/${list.items[0].id}`).set(auth(t1))).status).toBe(200);
  });
});

describe("الرسائل بضوابط", () => {
  it("الطالب يراسل معلمه، المعلم يرد، الإشعار بعنوان الرسالة بس، والقراءة بتتتبع", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const t1id = w.users["t1@x.test"]!.id;
    const opts = (await request(app).get(`/api/courses/${w.A}/messageable`).set(auth(mona))).body;
    expect(opts.items).toEqual([{ id: t1id, name: "معلمة أولى", role: "staff" }]);
    const t = await post(mona, `/api/courses/${w.A}/threads`, { subject: "سؤال في الدرس", body: "ممكن توضيح التمرين 3؟ رقم هاتفي 0100", recipientIds: [t1id] });
    expect(t.status).toBe(201);
    const n = await prisma.notification.findFirstOrThrow({ where: { type: "message.received", recipientId: t1id } });
    expect([n.title, n.body]).toEqual(["رسالة جديدة", "سؤال في الدرس"]);
    expect(n.body).not.toContain("0100");
    let inbox = (await request(app).get("/api/threads").set(auth(t1))).body;
    expect(inbox.items[0]).toMatchObject({ subject: "سؤال في الدرس", unread: true });
    const view = (await request(app).get(`/api/threads/${t.body.id}`).set(auth(t1))).body;
    expect(view.messages).toHaveLength(1);
    expect(view.messages[0]).toMatchObject({ sender: "منى أحمد" });
    inbox = (await request(app).get("/api/threads").set(auth(t1))).body;
    expect(inbox.items[0].unread).toBe(false);
    expect((await post(t1, `/api/threads/${t.body.id}/messages`, { body: "طبعًا، راجع المثال 2" })).status).toBe(201);
    expect((await request(app).get("/api/threads").set(auth(mona))).body.items[0]).toMatchObject({ unread: true, last: { preview: "طبعًا، راجع المثال 2" } });
  });

  it("الضوابط: طالب لطالب ممنوع، ولي أمر لولي أمر، طالب لولي أمر، معلم شعبة تانية، وناس مش في الشعبة", async () => {
    const w = await courseWorld();
    const mona = await w.login(await w.emailOf("1")), dad = await w.login("dad@x.test");
    const lailaId = w.studentId["3"]!, t2id = w.users["t2@x.test"]!.id, p3 = w.users["p3@x.test"]!.id, dadId = w.users["dad@x.test"]!.id, t1id = w.users["t1@x.test"]!.id;
    const to = (tok: string, section: string, ids: string[]) => post(tok, `/api/courses/${section}/threads`, { subject: "موضوع", body: "نص", recipientIds: ids });
    expect((await to(mona, w.A, [lailaId])).body.error.code).toBe("recipient_not_allowed"); // طالب لطالب
    expect((await to(mona, w.A, [dadId])).body.error.code).toBe("recipient_not_allowed"); // طالب لولي أمر
    expect((await to(mona, w.A, [t2id])).body.error.code).toBe("recipient_not_allowed"); // معلم شعبة تانية
    expect((await to(mona, w.A, [t1id, lailaId])).status).toBe(403); // مختلط: بيترفض كله
    expect((await to(mona, w.B, [t2id])).status).toBe(404); // شعبة مش بتاعتها
    // ولي الأمر: لازم موافقة، وبعدها لمعلمي شعبة ابنه بس
    expect((await to(dad, w.A, [t1id])).body.error.code).toBe("consent_required");
    await post(dad, `/api/me/children/${w.studentId["1"]}/consent`, { kind: "data_processing", granted: true });
    expect((await to(dad, w.A, [t1id])).status).toBe(201);
    expect((await to(dad, w.A, [p3])).body.error.code).toBe("recipient_not_allowed"); // ولي أمر لولي أمر
    expect((await to(dad, w.A, [mona && w.studentId["1"]!])).status).toBe(403); // ولي أمر لطالب
    // المعلم: لطلابه وأولياء أمورهم بس
    const t1 = await w.login("t1@x.test");
    expect((await to(t1, w.A, [w.studentId["1"]!, dadId, p3])).status).toBe(201);
    expect((await to(t1, w.A, [w.studentId["2"]!])).body.error.code).toBe("recipient_not_allowed"); // عمر مش في الشعبة
    expect((await to(t1, w.A, [])).status).toBe(400);
  });

  it("إعدادات المنصة بتقفل مراسلة الطلاب، وسقف الرسائل في الساعة، والخصوصية: محدش يقرا محادثة مش فيها", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3"));
    const t1id = w.users["t1@x.test"]!.id;
    await prisma.platformSetting.create({ data: { key: "messaging.studentsCanInitiate", value: false } });
    expect((await request(app).get(`/api/courses/${w.A}/messageable`).set(auth(mona))).body.items).toEqual([]);
    expect((await post(mona, `/api/courses/${w.A}/threads`, { subject: "x1", body: "xx", recipientIds: [t1id] })).body.error.code).toBe("recipient_not_allowed");
    // المعلم لسه يقدر يبدأ ويرد
    const t = await post(t1, `/api/courses/${w.A}/threads`, { subject: "ملاحظة", body: "تحتاج مراجعة", recipientIds: [w.studentId["1"]!] });
    expect(t.status).toBe(201);
    expect((await post(mona, `/api/threads/${t.body.id}/messages`, { body: "تمام" })).status).toBe(201); // الرد مسموح
    expect((await request(app).get(`/api/threads/${t.body.id}`).set(auth(laila))).status).toBe(404);
    expect((await post(laila, `/api/threads/${t.body.id}/messages`, { body: "تدخل" })).status).toBe(404);
    expect((await request(app).get(`/api/threads/${t.body.id}`).set(auth(w.o.token))).status).toBe(404); // حتى الأدمن مش مشارك
    await prisma.platformSetting.create({ data: { key: "messaging.maxPerHour", value: 2 } });
    expect((await post(t1, `/api/threads/${t.body.id}/messages`, { body: "رسالة 2" })).status).toBe(201);
    const limited = await post(t1, `/api/threads/${t.body.id}/messages`, { body: "رسالة 3" });
    expect([limited.status, limited.body.error.code]).toEqual([429, "message_rate_limited"]);
  });
});

describe("التقويم", () => {
  it("المواعيد القادمة: تكليف واختبار، حسب الدور: الطالب شعبه، ولي الأمر أبناؤه بعد الموافقة، والمعلم شعبه", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), t2 = await w.login("t2@x.test"), mona = await w.login(await w.emailOf("1")), dad = await w.login("dad@x.test");
    const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
    await post(t1, `/api/courses/${w.A}/assignments`, { title: "واجب بعد يومين", maxPoints: 10, publish: true, dueAt: day(2) });
    await post(t1, `/api/courses/${w.A}/assignments`, { title: "واجب بعيد جدًا", maxPoints: 10, publish: true, dueAt: day(200) });
    await post(t1, `/api/courses/${w.A}/assignments`, { title: "واجب مسودة", maxPoints: 10, dueAt: day(3) });
    const q = (await post(t1, `/api/courses/${w.A}/quizzes`, { title: "اختبار", opensAt: day(1), closesAt: day(5), publish: true })).body.id;
    void q;
    await post(t2, `/api/courses/${w.B}/assignments`, { title: "واجب علوم", maxPoints: 10, publish: true, dueAt: day(4) });
    const cal = async (tok: string) => (await request(app).get("/api/me/calendar").set(auth(tok))).body.items.map((i: any) => `${i.type}:${i.title}`);
    expect(await cal(mona)).toEqual(["quiz_opens:اختبار", "assignment_due:واجب بعد يومين", "quiz_closes:اختبار"]);
    expect(await cal(t1)).toEqual(["quiz_opens:اختبار", "assignment_due:واجب بعد يومين", "assignment_due:واجب مسودة", "quiz_closes:اختبار"]); // المعلم يشوف المسودة
    expect(await cal(t2)).toEqual(["assignment_due:واجب علوم"]);
    expect(await cal(dad)).toEqual([]); // لسه مفيش موافقة
    await post(dad, `/api/me/children/${w.studentId["1"]}/consent`, { kind: "data_processing", granted: true });
    const dadCal = (await request(app).get("/api/me/calendar").set(auth(dad))).body.items;
    expect(dadCal.map((i: any) => i.title)).toEqual(["اختبار", "واجب بعد يومين", "اختبار"]);
    expect(dadCal[0].studentId).toBe(w.studentId["1"]);
    // نافذة أطول تشمل البعيد
    expect((await request(app).get("/api/me/calendar?days=120").set(auth(mona))).body.total).toBe(3);
    expect((await request(app).get("/api/me/calendar?days=400").set(auth(mona))).body.total).toBe(3); // الحد الأقصى 120 يوم
    expect((await request(app).get("/api/me/calendar?from=nope").set(auth(mona))).status).toBe(400);
  });
});
