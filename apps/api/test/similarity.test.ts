import request from "supertest";
import { describe, expect, it } from "vitest";
import { overlapPercent, shingles } from "../src/services/similarity";
import { app, auth } from "./helpers";
import { courseWorld } from "./course-helpers";

describe("كشف التشابه (L5)", () => {
  it("الوحدة: التطبيع العربي، والنصوص القصيرة مفيهاش إشارة", () => {
    const a = shingles("الأرض كروية الشكل وتدور حول الشمس كل سنة"), b = shingles("الارض كرويه الشكل وتدور حول الشمس كل سنه");
    expect(overlapPercent(a, b)).toBe(100);
    expect(shingles("نص قصير").size).toBe(0);
    expect(overlapPercent(a, shingles("موضوع مختلف تمامًا عن كل ما سبق من كلام هنا"))).toBe(0);
  });

  it("المعلم يشوف الإشارة بين تسليمين متشابهين، والطالب مايقدرش يشوفها", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3"));
    const a = await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title: "مقال", maxPoints: 10, publish: true });
    const text = "التمثيل الضوئي عملية تحول فيها النباتات الخضراء ضوء الشمس إلى طاقة كيميائية مخزنة في الجلوكوز";
    await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(mona)).send({ text });
    await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(laila)).send({ text: text + " وهذا ملخصي الخاص" });
    const r = await request(app).get(`/api/courses/assignments/${a.body.id}/similarity`).set(auth(t1));
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(2);
    expect(r.body.items.every((i: any) => i.flagged && i.percent >= 90 && i.similarTo)).toBe(true);
    expect((await request(app).get(`/api/courses/assignments/${a.body.id}/similarity`).set(auth(mona))).status).toBe(403);
  });
});
