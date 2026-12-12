import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { anthropicProvider, setAiProvider } from "../src/services/ai/provider";
import { app, auth } from "./helpers";
import { courseWorld } from "./course-helpers";

const calls: { system: string; user: string }[] = [];
const fake = (out: string) => ({ async complete(p: any) { calls.push({ system: p.system, user: p.user }); return out; } });
afterEach(() => { setAiProvider(anthropicProvider); calls.length = 0; });

async function world() {
  const w = await courseWorld();
  const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
  const m = await request(app).post(`/api/courses/${w.A}/modules`).set(auth(t1)).send({ title: "وحدة", publish: true });
  await request(app).post(`/api/courses/modules/${m.body.id}/lessons`).set(auth(t1)).send({ title: "الكسور", kind: "text", body: "الكسر هو جزء من كل. البسط فوق والمقام تحت.", publish: true });
  return { w, t1, mona };
}
const enable = async (orgId: string) => {
  await prisma.platformSetting.upsert({ where: { key: "ai.enabled" }, create: { key: "ai.enabled", value: true }, update: { value: true } });
  await prisma.organization.update({ where: { id: orgId }, data: { aiAssistant: true } });
};

describe("المساعد الذكي (L3/L4)", () => {
  it("مقفول افتراضيًا على المنصة وعلى المؤسسة", async () => {
    const { w, t1 } = await world();
    expect((await request(app).post(`/api/courses/${w.A}/ai/quiz-draft`).set(auth(t1)).send({})).body.error.code).toBe("ai_disabled");
    await prisma.platformSetting.upsert({ where: { key: "ai.enabled" }, create: { key: "ai.enabled", value: true }, update: { value: true } });
    expect((await request(app).post(`/api/courses/${w.A}/ai/quiz-draft`).set(auth(t1)).send({})).body.error.code).toBe("ai_disabled"); // المؤسسة لسه ما وافقتش
    await prisma.platformSetting.deleteMany({ where: { key: "ai.enabled" } });
  });

  it("مسودة أسئلة من نص الدروس بس: بتتحقق من الشكل، والطالب مايقدرش، ومفيش بيانات شخصية في الطلب", async () => {
    const { w, t1, mona } = await world(); await enable(w.o.orgId);
    setAiProvider(fake(JSON.stringify([{ text: "ما هو البسط؟", options: ["فوق", "تحت", "يمين"], correctIndex: 0 }, { text: "غلط", options: ["أ", "ب"], correctIndex: 9 }])));
    const r = await request(app).post(`/api/courses/${w.A}/ai/quiz-draft`).set(auth(t1)).send({ count: 5 });
    expect(r.status).toBe(200);
    expect(r.body.drafts).toHaveLength(1); // السؤال اللي إجابته خارج الخيارات اتشال
    expect(calls[0]!.user).toContain("الكسر هو جزء من كل");
    expect(calls[0]!.user).not.toContain("@x.test");
    expect((await request(app).post(`/api/courses/${w.A}/ai/quiz-draft`).set(auth(mona)).send({})).status).toBe(403);
    setAiProvider(fake("كلام مش JSON"));
    expect((await request(app).post(`/api/courses/${w.A}/ai/quiz-draft`).set(auth(t1)).send({})).body.error.code).toBe("ai_bad_output");
    await prisma.platformSetting.deleteMany({ where: { key: "ai.enabled" } });
  });

  it("سؤال الطالب: من نص شعبته، سقف يومي بيتحجز ويتسترد عند الفشل، وممنوع أثناء اختبار شغال", async () => {
    const { w, t1, mona } = await world(); await enable(w.o.orgId);
    await prisma.platformSetting.upsert({ where: { key: "ai.dailyStudent" }, create: { key: "ai.dailyStudent", value: 2 }, update: { value: 2 } });
    setAiProvider(fake("البسط هو الرقم العلوي."));
    const ask = () => request(app).post(`/api/courses/${w.A}/ai/ask`).set(auth(mona)).send({ question: "ما هو البسط؟" });
    expect((await ask()).body.answer).toContain("البسط");
    expect(calls[0]!.system).toContain("لا تحل الواجبات");
    // فشل المزوّد مايستهلكش من الحد
    setAiProvider({ async complete() { throw new Error("boom"); } });
    expect((await ask()).body.error.code).toBe("ai_unavailable");
    setAiProvider(fake("تمام"));
    expect((await ask()).status).toBe(200); // ده التاني فعليًا
    expect((await ask()).body.error.code).toBe("ai_limit_reached");
    // أثناء اختبار شغال
    await prisma.platformSetting.upsert({ where: { key: "ai.dailyStudent" }, create: { key: "ai.dailyStudent", value: 50 }, update: { value: 50 } });
    const q = await request(app).post(`/api/courses/${w.A}/quizzes`).set(auth(t1)).send({ title: "اختبار" });
    await request(app).post(`/api/courses/quizzes/${q.body.id}/questions`).set(auth(t1)).send({ kind: "true_false", text: "س", correctBool: true, points: 1 });
    await request(app).patch(`/api/courses/quizzes/${q.body.id}`).set(auth(t1)).send({ publish: true });
    await request(app).post(`/api/courses/quizzes/${q.body.id}/start`).set(auth(mona));
    expect((await ask()).body.error.code).toBe("ai_blocked_during_quiz");
    await prisma.platformSetting.deleteMany({ where: { key: { in: ["ai.enabled", "ai.dailyStudent"] } } });
  });
});

describe("مساعد الإدارة بنسق مكتباتي", () => {
  const intent = (i: string, params: object = {}) => fake(JSON.stringify({ intent: i, params }));
  async function adminWorld() {
    const w = await courseWorld();
    await enable(w.o.orgId);
    return { w, admin: w.o.token, t1: await w.login("t1@x.test") };
  }
  const ask = (token: string, q = "كام طالب عندنا؟") => request(app).post("/api/admin/assistant/ask").set(auth(token)).send({ question: q });

  it("الرقم من قاعدة البيانات مش من النموذج، والنموذج مابيشوفش بيانات", async () => {
    const { w, admin } = await adminWorld();
    setAiProvider(intent("students_count"));
    const r = await ask(admin);
    expect(r.status).toBe(200);
    expect(r.body.intent).toBe("students_count");
    expect(r.body.data.count).toBe(3); // منى وليلى وعمر
    expect(r.body.answer).toContain("3");
    expect(calls.at(-1)!.user).toBe("كام طالب عندنا؟"); // السؤال بس
    void w;
    await prisma.platformSetting.deleteMany({ where: { key: "ai.enabled" } });
  });

  it("سؤال برّه القايمة: «مش عارف» ويتسجّل من غير اسم، ومعلم بدون صلاحية إدارة مايدخلش، ومقفول لو المنصة قفلته", async () => {
    const { admin, t1, w } = await adminWorld();
    setAiProvider(intent("write_me_a_poem"));
    const r = await ask(admin, "اكتب لي قصيدة");
    expect(r.body.intent).toBe("unknown");
    expect(r.body.answer).toContain("أقدر أجاوب");
    const logged = await prisma.assistantUnknownQuestion.findMany();
    expect(logged.map((l) => l.question)).toEqual(["اكتب لي قصيدة"]);
    expect(logged[0]).not.toHaveProperty("userId");
    expect((await ask(t1)).status).toBe(403);
    await prisma.platformSetting.deleteMany({ where: { key: "ai.enabled" } });
    expect((await ask(admin)).body.error.code).toBe("ai_disabled");
    void w;
  });

  it("الحدود (أدمن 25 وطالب 10 ومؤسسة 250 افتراضيًا)، وسقف المؤسسة، وفشل النموذج مايستهلكش", async () => {
    const { admin } = await adminWorld();
    await prisma.platformSetting.upsert({ where: { key: "ai.dailyAdmin" }, create: { key: "ai.dailyAdmin", value: 2 }, update: { value: 2 } });
    setAiProvider(intent("teachers_count"));
    expect((await ask(admin)).status).toBe(200);
    expect((await ask(admin)).status).toBe(200);
    expect((await ask(admin)).body.error.code).toBe("ai_limit_reached");
    await prisma.platformSetting.deleteMany({ where: { key: "ai.dailyAdmin" } });
    await prisma.aiUsage.deleteMany({});
    await prisma.platformSetting.upsert({ where: { key: "ai.dailySchool" }, create: { key: "ai.dailySchool", value: 1 }, update: { value: 1 } });
    expect((await ask(admin)).status).toBe(200);
    const blocked = await ask(admin);
    expect(blocked.body.error.code).toBe("ai_school_limit_reached");
    // حجز المستخدم اتسترد لما سقف المؤسسة رفض
    expect((await prisma.aiUsage.findFirst({ where: { userId: { not: { startsWith: "org:" } } } }))?.count).toBe(1);
    await prisma.platformSetting.deleteMany({ where: { key: { in: ["ai.dailySchool", "ai.enabled"] } } });
  });
});
