import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { cleanTags } from "../src/routes/magazine";
import { app, auth } from "./helpers";
import { courseWorld } from "./course-helpers";

const PNG = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 7)]);
const MP4 = () => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(40, 1)]);
async function up(token: string, schoolId: string, data: Buffer, filename: string, purpose = "magazine") {
  const init = await request(app).post("/api/uploads").set(auth(token)).send({ filename, size: data.length, purpose, schoolId });
  if (init.status !== 201) return { init };
  await request(app).put(`/api/uploads/${init.body.id}/chunks/0`).set(auth(token)).set("content-type", "application/octet-stream").send(data);
  const done = await request(app).post(`/api/uploads/${init.body.id}/complete`).set(auth(token)).send({});
  return { init, done, fileId: done.body?.result?.fileId as string | undefined };
}

describe("مجلة المدرسة بنسق مكتباتي", () => {
  it("المواضيع: تنضيف وبدون تكرار وحد 8", () => {
    expect(cleanTags(" #علوم ، علوم ,رياضة\nفن")).toEqual(["علوم", "رياضة", "فن"]);
    expect(cleanTags(Array.from({ length: 20 }, (_, i) => "t" + i))).toHaveLength(8);
  });

  it("الكتابة للمسؤول ومن يعيّنه فقط (مش الطلاب)، والقراءة للمنشور", async () => {
    const w = await courseWorld();
    const sid = w.o.schoolId, admin = w.o.token;
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const post = (token: string, over = {}) => request(app).post("/api/magazine").set(auth(token)).send({ title: "فوز فريق المدرسة", schoolId: sid, kind: "competition", ...over });
    expect((await post(t1)).body.error.code).toBe("not_magazine_editor");
    expect((await post(mona)).status).toBe(403);
    // المسؤول يعيّن المعلمة محررة، والطالب مايتعيّنش
    expect((await request(app).put(`/api/magazine/editors/${w.users["t1@x.test"]!.id}`).set(auth(t1)).send({ editor: true })).status).toBe(403);
    expect((await request(app).put(`/api/magazine/editors/${w.users["t1@x.test"]!.id}`).set(auth(admin)).send({ editor: true })).status).toBe(200);
    expect((await request(app).put(`/api/magazine/editors/${w.studentId["1"]}`).set(auth(admin)).send({ editor: true })).status).toBe(404);
    const mine = await post(t1, { schoolId: undefined, byline: "قسم الميديا", tags: "#مسابقة، رياضة", accent: "#7C3AED", emoji: "🏆" });
    expect(mine.status).toBe(201);
    expect(mine.body.byline).toBe("قسم الميديا");
    expect(mine.body.status).toBe("draft");
    // الطالب مايشوفش المسودة، والمحرر يشوفها
    expect((await request(app).get("/api/magazine").set(auth(mona))).body.items).toHaveLength(0);
    expect((await request(app).get("/api/magazine").set(auth(t1))).body.items).toHaveLength(1);
    await request(app).put(`/api/magazine/${mine.body.id}`).set(auth(t1)).send({ status: "published" });
    const seen = await request(app).get("/api/magazine").set(auth(mona));
    expect(seen.body.items).toHaveLength(1);
    expect(seen.body.canEdit).toBe(false);
    const first = (await prisma.magazinePost.findUniqueOrThrow({ where: { id: mine.body.id } })).publishedAt!;
    await request(app).put(`/api/magazine/${mine.body.id}`).set(auth(t1)).send({ status: "draft" });
    await request(app).put(`/api/magazine/${mine.body.id}`).set(auth(t1)).send({ status: "published", title: "عنوان معدّل" });
    expect((await prisma.magazinePost.findUniqueOrThrow({ where: { id: mine.body.id } })).publishedAt!.getTime()).toBe(first.getTime()); // تاريخ أول نشر ثابت
    // رابط خارجي: http/https بس
    expect((await post(admin, { linkUrl: "javascript:alert(1)" })).body.error.code).toBe("invalid_link");
    expect((await post(admin, { linkUrl: "https://youtu.be/x" })).status).toBe(201);
    // فلتر نوع وموضوع
    expect((await request(app).get("/api/magazine?tag=رياضة").set(auth(mona))).body.items).toHaveLength(1);
    expect((await request(app).get("/api/magazine?kind=honor").set(auth(mona))).body.items).toHaveLength(0);
    // مؤسسة تانية
    const other = await courseWorld();
    expect((await request(app).put(`/api/magazine/${mine.body.id}`).set(auth(other.o.token)).send({ title: "اختراق" })).status).toBe(404);
  });

  it("الصور والفيديو: ملفات المجلة بس، وبتتقرا لما المنشور منشور، وبتتمسح مع المقال", async () => {
    const w = await courseWorld();
    const sid = w.o.schoolId, admin = w.o.token;
    const mona = await w.login(await w.emailOf("1"));
    const img = await up(admin, sid, PNG(), "a.png"), vid = await up(admin, sid, MP4(), "v.mp4");
    expect([img.done?.status, vid.done?.status]).toEqual([201, 201]);
    expect((await up(admin, sid, Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(100, 65)]), "a.pdf")).done?.status).toBe(415);
    const lf = await up(admin, sid, PNG(), "l.png", "lostfound");
    expect((await request(app).post("/api/magazine").set(auth(admin)).send({ title: "عنوان", schoolId: sid, mediaFileIds: [lf.fileId] })).body.error.code).toBe("file_not_found");
    const p = await request(app).post("/api/magazine").set(auth(admin)).send({ title: "حفل التكريم", schoolId: sid, mediaFileIds: [img.fileId, vid.fileId] });
    expect(p.status).toBe(201);
    expect((await request(app).get(`/api/files/${img.fileId}/link`).set(auth(mona))).status).toBe(404); // مسودة
    await request(app).put(`/api/magazine/${p.body.id}`).set(auth(admin)).send({ status: "published" });
    expect((await request(app).get(`/api/files/${img.fileId}/link`).set(auth(mona))).status).toBe(200);
    await request(app).delete(`/api/magazine/${p.body.id}`).set(auth(admin));
    expect(await prisma.fileObject.count({ where: { id: { in: [img.fileId!, vid.fileId!] } } })).toBe(0);
  });

  it("الصفحة العامة: مقفولة افتراضيًا، منشور فقط من غير أي معرّف داخلي أو اسم حساب، وفلتر وفاسيت", async () => {
    const w = await courseWorld();
    const sid = w.o.schoolId, admin = w.o.token, code = w.o.code;
    const t1 = await w.login("t1@x.test");
    const img = await up(admin, sid, PNG(), "a.png");
    await request(app).post("/api/magazine").set(auth(admin)).send({ title: "خبر منشور", schoolId: sid, status: "published", tags: ["علوم"], mediaFileIds: [img.fileId] });
    await request(app).post("/api/magazine").set(auth(admin)).send({ title: "مسودة سرية", schoolId: sid });
    expect((await request(app).get(`/api/magazine/public/${code}/${sid}`)).status).toBe(404);
    expect((await request(app).put(`/api/magazine/settings?schoolId=${sid}`).set(auth(t1)).send({ enabled: true })).status).toBe(403);
    await request(app).put(`/api/magazine/settings?schoolId=${sid}`).set(auth(admin)).send({ enabled: true });
    const pub = await request(app).get(`/api/magazine/public/${code}/${sid}`);
    expect(pub.status).toBe(200);
    expect(pub.body.posts).toHaveLength(1);
    expect(Object.keys(pub.body.posts[0]).sort()).toEqual(["accent", "body", "byline", "customKind", "emoji", "id", "kind", "linkUrl", "media", "publishedAt", "tags", "title"]);
    expect(pub.body.posts[0].media[0].kind).toBe("image");
    expect((await request(app).get(pub.body.posts[0].media[0].url)).status).toBe(200);
    expect((await request(app).get(`/api/magazine/public/${code}/${sid}?tag=علوم`)).body.posts).toHaveLength(1);
    expect((await request(app).get(`/api/magazine/public/${code}/${sid}?tag=غير`)).body.posts).toHaveLength(0);
    expect((await request(app).get(`/api/magazine/public/${code}/${sid}/facets`)).body.tags).toEqual([{ tag: "علوم", count: 1 }]);
    expect((await request(app).get(`/api/magazine/public/wrongcode/${sid}`)).status).toBe(404);
    await request(app).put(`/api/magazine/settings?schoolId=${sid}`).set(auth(admin)).send({ enabled: false });
    expect((await request(app).get(`/api/magazine/public/${code}/${sid}`)).status).toBe(404);
  });
});
