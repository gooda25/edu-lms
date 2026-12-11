import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth } from "./helpers";
import { courseWorld } from "./course-helpers";

const MP3 = (n = 0) => Buffer.concat([Buffer.from("ID3"), Buffer.alloc(200 + n, 1)]);
const WEBM = () => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(300, 2)]);
const OGG = () => Buffer.concat([Buffer.from("OggS"), Buffer.alloc(300, 3)]);

const criteria = [
  { title: "الفهم", levels: [{ label: "ممتاز", points: 4 }, { label: "جيد", points: 3 }, { label: "ضعيف", points: 1 }] },
  { title: "العرض", description: "ترتيب الإجابة", levels: [{ label: "ممتاز", points: 6 }, { label: "ضعيف", points: 2 }] },
];

async function setup() {
  const w = await courseWorld();
  const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3")), dad = await w.login("dad@x.test");
  const a = await request(app).post(`/api/courses/${w.A}/assignments`).set(auth(t1)).send({ title: "عرض", maxPoints: 20, publish: true });
  const sub = await request(app).post(`/api/courses/assignments/${a.body.id}/submit`).set(auth(mona)).send({ text: "إجابتي" });
  return { w, t1, mona, laila, dad, aId: a.body.id as string, subId: sub.body.id as string };
}
async function upload(token: string, sectionId: string, purpose: string, filename: string, data: Buffer) {
  const init = await request(app).post("/api/uploads").set(auth(token)).send({ filename, size: data.length, purpose, sectionId });
  if (init.status !== 201) return { init };
  await request(app).put(`/api/uploads/${init.body.id}/chunks/0`).set(auth(token)).set("content-type", "application/octet-stream").send(data);
  const done = await request(app).post(`/api/uploads/${init.body.id}/complete`).set(auth(token)).send({});
  return { init, done, fileId: done.body?.result?.fileId as string | undefined };
}

describe("الرُبريك والتعليق الصوتي (L7)", () => {
  it("المعلم يبني الرُبريك، والطالب يشوفه، وصلاحيات التعديل والتحققات", async () => {
    const s = await setup();
    const bad = (c: unknown) => request(app).put(`/api/courses/assignments/${s.aId}/rubric`).set(auth(s.t1)).send({ criteria: c });
    expect((await bad([])).status).toBe(400);
    expect((await bad([{ title: "x", levels: [{ label: "واحد", points: 1 }] }])).status).toBe(400); // مستويين على الأقل
    expect((await bad([{ title: "x", levels: [{ label: "أ", points: 0 }, { label: "ب", points: 0 }] }])).body.error.code).toBe("rubric_zero");
    expect((await request(app).put(`/api/courses/assignments/${s.aId}/rubric`).set(auth(s.mona)).send({ criteria })).status).toBe(403);
    const ok = await bad(criteria);
    expect([ok.status, ok.body.maxTotal]).toEqual([200, 10]);
    expect(ok.body.criteria.every((c: any) => c.id)).toBe(true);
    const seen = await request(app).get(`/api/courses/assignments/${s.aId}/rubric`).set(auth(s.mona));
    expect(seen.body.criteria.map((c: any) => c.title)).toEqual(["الفهم", "العرض"]);
    // مؤسسة تانية مبتشوفش
    const other = await courseWorld();
    expect((await request(app).get(`/api/courses/assignments/${s.aId}/rubric`).set(auth(other.o.token))).status).toBe(404);
  });

  it("التصحيح بالرُبريك: الدرجة بتتحسب من المستويات وتتحوّل لدرجة التكليف، ويتحقق من الاختيارات", async () => {
    const s = await setup();
    const put = await request(app).put(`/api/courses/assignments/${s.aId}/rubric`).set(auth(s.t1)).send({ criteria });
    const [c1, c2] = put.body.criteria;
    const grade = (rubric: unknown, extra: object = {}) => request(app).post(`/api/courses/submissions/${s.subId}/grade`).set(auth(s.t1)).send({ rubric, ...extra });
    // اختيارات ناقصة أو غلط
    expect((await grade([{ criterionId: c1.id, levelIndex: 0 }])).body.error.code).toBe("criterion_missing");
    expect((await grade([{ criterionId: c1.id, levelIndex: 9 }, { criterionId: c2.id, levelIndex: 0 }])).status).toBe(400);
    expect((await grade([{ criterionId: c1.id, levelIndex: 0 }, { criterionId: "nope", levelIndex: 0 }])).status).toBe(400);
    expect((await request(app).post(`/api/courses/submissions/${s.subId}/grade`).set(auth(s.t1)).send({})).status).toBe(400); // لا درجة ولا رُبريك
    // ممتاز (4) + ضعيف (2) = 6 من 10 = 60% من 20 = 12
    const r = await grade([{ criterionId: c1.id, levelIndex: 0, comment: "فهم ممتاز" }, { criterionId: c2.id, levelIndex: 1 }], { returnToStudent: true, feedback: "كمّل" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.result).toMatchObject({ score: "12.00" });
    const mine = await request(app).get(`/api/courses/assignments/${s.aId}/mine`).set(auth(s.mona));
    expect(mine.body.submissions[0]).toMatchObject({ score: "12.00", feedback: "كمّل" });
    expect(mine.body.submissions[0].rubricScores).toEqual([
      { criterionId: c1.id, levelIndex: 0, comment: "فهم ممتاز", points: 4 }, { criterionId: c2.id, levelIndex: 1, points: 2 }]);
    // بعد التصحيح بالرُبريك: تعديله ممنوع
    expect((await request(app).put(`/api/courses/assignments/${s.aId}/rubric`).set(auth(s.t1)).send({ criteria })).body.error.code).toBe("rubric_in_use");
    // الدرجة اليدوية لسه شغالة لتكليف من غير رُبريك
    const a2 = await request(app).post(`/api/courses/${s.w.A}/assignments`).set(auth(s.t1)).send({ title: "يدوي", maxPoints: 10, publish: true });
    const s2 = await request(app).post(`/api/courses/assignments/${a2.body.id}/submit`).set(auth(s.mona)).send({ text: "x" });
    expect((await request(app).post(`/api/courses/submissions/${s2.body.id}/grade`).set(auth(s.t1)).send({ score: 7 })).body.result.score).toBe("7.00");
    expect((await request(app).post(`/api/courses/submissions/${s2.body.id}/grade`).set(auth(s.t1)).send({ rubric: [{ criterionId: "x", levelIndex: 0 }] })).body.error.code).toBe("no_rubric");
  });

  it("التعليق الصوتي: المعلم يرفع ويرفق، والطالب يسمعه بعد التسليم بس، وغير الصوت مرفوض", async () => {
    const s = await setup();
    const sec = s.w.A;
    // الطالب مينفعش يرفع تعليق، والملف غير الصوتي مرفوض
    expect((await upload(s.mona, sec, "feedback", "a.mp3", MP3())).init.status).toBe(403);
    const pdf = await upload(s.t1, sec, "feedback", "a.pdf", Buffer.from("%PDF-1.4\n" + "A".repeat(200)));
    expect(pdf.done?.status).toBeGreaterThanOrEqual(400);
    for (const [name, data] of [["a.mp3", MP3()], ["a.webm", WEBM()], ["a.ogg", OGG()]] as const) {
      const up = await upload(s.t1, sec, "feedback", name, data);
      expect([name, up.done?.status, !!up.fileId]).toEqual([name, 201, true]);
    }
    const up = await upload(s.t1, sec, "feedback", "تعليق.mp3", MP3(5));
    const grade = (extra: object) => request(app).post(`/api/courses/submissions/${s.subId}/grade`).set(auth(s.t1)).send({ score: 15, ...extra });
    expect((await grade({ audioFileId: "nonexistent" })).body.error.code).toBe("bad_audio");
    // ملف تعليق صوتي رفعه مستخدم تاني مرفوض (مش بتاع المصحّح)
    const foreign = await prisma.fileObject.create({ data: { orgId: s.w.o.orgId, schoolId: (await prisma.school.findFirstOrThrow({ where: { orgId: s.w.o.orgId } })).id, path: "x/y/z", mime: "audio/mpeg", sizeBytes: 10, sha256: "0".repeat(64), purpose: "feedback", createdBy: s.w.users["t2@x.test"]!.id } });
    expect((await grade({ audioFileId: foreign.id })).body.error.code).toBe("bad_audio");
    expect((await grade({ audioFileId: up.fileId })).status).toBe(200); // اتصحّح من غير تسليم للطالب
    const link = (token: string) => request(app).get(`/api/files/${up.fileId}/link`).set(auth(token));
    expect((await link(s.mona)).status).toBe(404); // قبل ما الدرجة تتسلّم للطالب
    expect((await link(s.t1)).status).toBe(200);
    expect((await link(s.laila)).status).toBe(404);
    await request(app).post(`/api/courses/assignments/${s.aId}/return`).set(auth(s.t1)).send({});
    expect((await link(s.mona)).status).toBe(200);
    expect((await link(s.laila)).status).toBe(404); // زميلة مبتسمعش
    const mine = await request(app).get(`/api/courses/assignments/${s.aId}/mine`).set(auth(s.mona));
    expect(mine.body.submissions[0].feedbackAudioId).toBe(up.fileId);
    expect(await prisma.fileObject.findUniqueOrThrow({ where: { id: up.fileId! } })).toMatchObject({ purpose: "feedback" });
  });
});
