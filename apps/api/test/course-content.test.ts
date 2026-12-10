import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { cleanupUploads } from "../src/core/uploads";
import { app, auth } from "./helpers";
import { courseWorld, MP4, PDF, uploadFile } from "./course-helpers";

describe("المقرر والدروس", () => {
  it("المعلم يبني وحدة ودروس (نص ورابط)، والمسودة مخفية عن الطالب وولي الأمر، والنشر بيظهرها", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test");
    const m = await request(app).post(`/api/courses/${w.A}/modules`).set(auth(t1)).send({ title: "الوحدة الأولى" });
    expect(m.status).toBe(201);
    const l1 = await request(app).post(`/api/courses/modules/${m.body.id}/lessons`).set(auth(t1)).send({ title: "مقدمة", kind: "text", body: "نص الدرس الأول", publish: true });
    const l2 = await request(app).post(`/api/courses/modules/${m.body.id}/lessons`).set(auth(t1)).send({ title: "رابط مفيد", kind: "link", url: "https://example.test/a" });
    expect([l1.status, l2.status]).toEqual([201, 201]);
    const mona = await w.login(await w.emailOf("1"));
    // الوحدة نفسها لسه مسودة
    expect((await request(app).get(`/api/courses/${w.A}`).set(auth(mona))).body.modules).toEqual([]);
    expect((await request(app).get(`/api/courses/${w.A}`).set(auth(t1))).body.modules[0].lessons).toHaveLength(2);
    await request(app).patch(`/api/courses/modules/${m.body.id}`).set(auth(t1)).send({ publish: true });
    const view = (await request(app).get(`/api/courses/${w.A}`).set(auth(mona))).body;
    expect(view).toMatchObject({ role: "student", course: { code: "M4" }, progress: { total: 1, completed: 0 } });
    expect(view.modules[0].lessons.map((l: any) => l.title)).toEqual(["مقدمة"]); // الرابط مسودة
    await request(app).patch(`/api/courses/lessons/${l2.body.id}`).set(auth(t1)).send({ publish: true });
    expect((await request(app).get(`/api/courses/${w.A}`).set(auth(mona))).body.modules[0].lessons).toHaveLength(2);
  });

  it("تقدّم الطالب: إكمال درس وإلغاؤه، ومحدش يكمل درس غير منشور أو مش بتاعه", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test");
    const m = (await request(app).post(`/api/courses/${w.A}/modules`).set(auth(t1)).send({ title: "و1", publish: true })).body.id;
    const l = (await request(app).post(`/api/courses/modules/${m}/lessons`).set(auth(t1)).send({ title: "درس", kind: "text", body: "نص", publish: true })).body.id;
    const draft = (await request(app).post(`/api/courses/modules/${m}/lessons`).set(auth(t1)).send({ title: "مسودة", kind: "text", body: "نص" })).body.id;
    const mona = await w.login(await w.emailOf("1")), omar = await w.login(await w.emailOf("2"));
    expect((await request(app).post(`/api/courses/lessons/${l}/complete`).set(auth(mona)).send({ done: true })).status).toBe(200);
    expect((await request(app).get(`/api/courses/${w.A}`).set(auth(mona))).body.progress).toEqual({ total: 1, completed: 1 });
    await request(app).post(`/api/courses/lessons/${l}/complete`).set(auth(mona)).send({ done: false });
    expect((await request(app).get(`/api/courses/${w.A}`).set(auth(mona))).body.progress.completed).toBe(0);
    expect((await request(app).post(`/api/courses/lessons/${draft}/complete`).set(auth(mona)).send({ done: true })).status).toBe(404);
    expect((await request(app).post(`/api/courses/lessons/${l}/complete`).set(auth(omar)).send({ done: true })).status).toBe(404); // عمر مش في الشعبة دي
    expect((await request(app).post(`/api/courses/lessons/${l}/complete`).set(auth(t1)).send({ done: true })).status).toBe(403); // المعلم مش طالب
  });

  it("الصلاحيات والعزل: الطالب مبيعدّلش، معلم شعبة تانية مبيشوفش، ولي الأمر بيقرا بعد الموافقة بس", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), t2 = await w.login("t2@x.test");
    const mona = await w.login(await w.emailOf("1")), dad = await w.login("dad@x.test");
    expect((await request(app).post(`/api/courses/${w.A}/modules`).set(auth(mona)).send({ title: "x1" })).status).toBe(403);
    expect((await request(app).post(`/api/courses/${w.A}/modules`).set(auth(t2)).send({ title: "x1" })).status).toBe(404);
    expect((await request(app).get(`/api/courses/${w.A}`).set(auth(t2))).status).toBe(404);
    expect((await request(app).get(`/api/courses/${w.B}`).set(auth(mona))).status).toBe(404); // منى مش في 1/B
    expect((await request(app).get(`/api/courses/${w.A}`).set(auth(dad))).body.error.code).toBe("consent_required");
    const mid = (await prisma.guardianLink.findFirstOrThrow({ where: { guardian: { email: "dad@x.test" }, studentId: w.studentId["1"] } })).studentId;
    await request(app).post(`/api/me/children/${mid}/consent`).set(auth(dad)).send({ kind: "data_processing", granted: true });
    const m = (await request(app).post(`/api/courses/${w.A}/modules`).set(auth(t1)).send({ title: "و", publish: true })).body.id;
    await request(app).post(`/api/courses/modules/${m}/lessons`).set(auth(t1)).send({ title: "درس", kind: "text", body: "نص", publish: true });
    const g = await request(app).get(`/api/courses/${w.A}`).set(auth(dad));
    expect(g.status).toBe(200);
    expect(g.body.role).toBe("guardian");
    expect((await request(app).post(`/api/courses/${w.A}/modules`).set(auth(dad)).send({ title: "x" })).status).toBe(403);
    // عمر (ابنه التاني) في 1/B بس: الأب مبيشوفش 1/B لأن موافقته لمنى بس
    expect((await request(app).get(`/api/courses/${w.B}`).set(auth(dad))).body.error.code).toBe("consent_required");
    // مقرراتي
    expect((await request(app).get("/api/courses").set(auth(t1))).body.items.map((s: any) => s.name)).toEqual(["4/A"]);
    expect((await request(app).get("/api/courses").set(auth(mona))).body.total).toBe(1);
    expect((await request(app).get("/api/courses").set(auth(w.o.token))).body.total).toBe(0); // الأدمن مش بيدرّس
  });

  it("درس رابط: http/https بس، ودرس نصي من غير نص مرفوض، وحذف الوحدة بيحذف دروسها", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test");
    const m = (await request(app).post(`/api/courses/${w.A}/modules`).set(auth(t1)).send({ title: "و" })).body.id;
    const post = (b: object) => request(app).post(`/api/courses/modules/${m}/lessons`).set(auth(t1)).send(b);
    expect((await post({ title: "x1", kind: "link", url: "javascript:alert(1)" })).status).toBe(400);
    expect((await post({ title: "x2", kind: "link", url: "ftp://a.test/x" })).status).toBe(400);
    expect((await post({ title: "x3", kind: "text", body: "  " })).body.error.code).toBe("body_required");
    expect((await post({ title: "x4", kind: "file" })).body.error.code).toBe("file_required");
    expect((await post({ title: "x5", kind: "video", fileId: "nope" })).body.error.code).toBe("file_not_found");
    const l = (await post({ title: "ok", kind: "text", body: "نص" })).body.id;
    await request(app).delete(`/api/courses/modules/${m}`).set(auth(t1));
    expect(await prisma.lesson.count({ where: { id: l } })).toBe(0);
  });
});

describe("رفع الملفات الكبيرة على أجزاء", () => {
  it("فيديو 7 ميجا على 3 أجزاء: بيتجمّع، بيتفحص من محتواه، ويتربط بدرس، والطالب بينزّله برابط موقّع", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const data = MP4(7 * 1024 * 1024);
    const up = await uploadFile(t1, w.A, "lesson", "درس.mp4", data);
    expect(up.init.body.chunks).toBe(3);
    expect(up.done!.status).toBe(201);
    const f = await prisma.fileObject.findUniqueOrThrow({ where: { id: up.fileId! } });
    expect(f).toMatchObject({ mime: "video/mp4", sizeBytes: data.length, purpose: "lesson", filename: "درس.mp4" });
    expect(f.path.startsWith(`${w.o.orgId}/${w.o.schoolId}/`)).toBe(true);
    expect(fs.existsSync(path.join(process.env.UPLOAD_DIR!, "tmp", up.id!))).toBe(false); // الأجزاء اتمسحت
    const m = (await request(app).post(`/api/courses/${w.A}/modules`).set(auth(t1)).send({ title: "و", publish: true })).body.id;
    const l = await request(app).post(`/api/courses/modules/${m}/lessons`).set(auth(t1)).send({ title: "فيديو", kind: "video", fileId: up.fileId, publish: true });
    expect(l.status).toBe(201);
    // الطالب: رابط موقّع قصير، والتنزيل بيدعم Range للتشغيل
    const link = await request(app).get(`/api/files/${up.fileId}/link`).set(auth(mona));
    expect(link.status).toBe(200);
    const full = await request(app).get(link.body.url);
    expect(full.status).toBe(200);
    expect(full.headers["content-type"]).toBe("video/mp4");
    expect(full.headers["x-content-type-options"]).toBe("nosniff");
    expect(Number(full.headers["content-length"])).toBe(data.length);
    const part = await request(app).get(link.body.url).set("range", "bytes=0-99");
    expect([part.status, part.headers["content-range"]]).toEqual([206, `bytes 0-99/${data.length}`]);
    expect((await request(app).get(link.body.url).set("range", "bytes=999999999-")).status).toBe(416);
    // رابط متعدّل أو منتهي أو لمستخدم تاني = مرفوض
    expect((await request(app).get(link.body.url.replace(/sig=\w{4}/, "sig=0000"))).status).toBe(403);
    expect((await request(app).get(link.body.url.replace(/exp=\d+/, "exp=1"))).status).toBe(403);
    expect((await request(app).get(link.body.url.replace(/uid=[\w-]+/, "uid=someone"))).status).toBe(403);
  });

  it("ملف الدرس غير المنشور أو لطالب من شعبة تانية مبيتنزّلش، والملف بدون درس لصاحبه بس", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), t2 = await w.login("t2@x.test");
    const mona = await w.login(await w.emailOf("1")), omar = await w.login(await w.emailOf("2"));
    const up = await uploadFile(t1, w.A, "lesson", "ورقة.pdf", PDF());
    expect((await request(app).get(`/api/files/${up.fileId}/link`).set(auth(t1))).status).toBe(200); // صاحبه
    expect((await request(app).get(`/api/files/${up.fileId}/link`).set(auth(mona))).status).toBe(404); // لسه مفيش درس
    const m = (await request(app).post(`/api/courses/${w.A}/modules`).set(auth(t1)).send({ title: "و", publish: true })).body.id;
    const l = (await request(app).post(`/api/courses/modules/${m}/lessons`).set(auth(t1)).send({ title: "pdf", kind: "file", fileId: up.fileId })).body.id; // مسودة
    expect((await request(app).get(`/api/files/${up.fileId}/link`).set(auth(mona))).status).toBe(404);
    await request(app).patch(`/api/courses/lessons/${l}`).set(auth(t1)).send({ publish: true });
    expect((await request(app).get(`/api/files/${up.fileId}/link`).set(auth(mona))).status).toBe(200);
    expect((await request(app).get(`/api/files/${up.fileId}/link`).set(auth(omar))).status).toBe(404);
    expect((await request(app).get(`/api/files/${up.fileId}/link`).set(auth(t2))).status).toBe(404);
    expect((await request(app).get(`/api/files/${up.fileId}/link`).set(auth(w.o.token))).status).toBe(200); // الأدمن في نطاقه
    const pdfRaw = await request(app).get((await request(app).get(`/api/files/${up.fileId}/link`).set(auth(mona))).body.url);
    expect(pdfRaw.headers["content-disposition"]).toContain("inline");
  });

  it("رفض: نوع مش معروف (exe بامتداد mp4)، حجم فوق الحد، جزء ناقص، حجم مش مطابق، وسقف المساحة", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const exe = await uploadFile(t1, w.A, "lesson", "video.mp4", Buffer.concat([Buffer.from("MZ\x90\x00"), Buffer.alloc(500)]));
    expect(exe.done!.status).toBe(415);
    expect(exe.done!.body.error.code).toBe("unsupported_file_type");
    // docx حقيقي بقبل، وzip عادي بامتداد docx لأ
    const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(26), Buffer.from("[Content_Types].xml"), Buffer.alloc(300)]);
    expect((await uploadFile(t1, w.A, "lesson", "ملخص.docx", docx)).done!.status).toBe(201);
    expect((await uploadFile(t1, w.A, "lesson", "fake.docx", Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(600)]))).done!.status).toBe(415);
    // أجزاء ناقصة
    const init = await request(app).post("/api/uploads").set(auth(t1)).send({ filename: "v.mp4", size: 3 * 1024 * 1024 + 100, purpose: "lesson", sectionId: w.A });
    await request(app).put(`/api/uploads/${init.body.id}/chunks/0`).set(auth(t1)).set("content-type", "application/octet-stream").send(MP4(3 * 1024 * 1024 - 20));
    expect((await request(app).post(`/api/uploads/${init.body.id}/complete`).set(auth(t1)).send({})).body.error.code).toBe("missing_chunks");
    // جزء بحجم غلط، ورقم جزء برا النطاق، وجزء أكبر من الحد
    expect((await request(app).put(`/api/uploads/${init.body.id}/chunks/1`).set(auth(t1)).set("content-type", "application/octet-stream").send(Buffer.alloc(50))).body.error.code).toBe("invalid_chunk");
    expect((await request(app).put(`/api/uploads/${init.body.id}/chunks/9`).set(auth(t1)).set("content-type", "application/octet-stream").send(Buffer.alloc(100))).body.error.code).toBe("invalid_chunk");
    expect((await request(app).put(`/api/uploads/${init.body.id}/chunks/0`).set(auth(t1)).set("content-type", "application/octet-stream").send(Buffer.alloc(3 * 1024 * 1024 + 5))).status).toBe(413);
    // حد الحجم من إعدادات المنصة (بعد ما خلصنا تجارب الأجزاء)
    await prisma.platformSetting.create({ data: { key: "files.maxUploadMb", value: 1 } });
    const big = await request(app).post("/api/uploads").set(auth(t1)).send({ filename: "v.mp4", size: 2 * 1024 * 1024, purpose: "lesson", sectionId: w.A });
    expect([big.status, big.body.error.code]).toEqual([413, "file_too_large"]);
    // الطالب مبيرفعش درس، والمعلم مبيرفعش تسليم، ومعلم شعبة تانية مبيرفعش في شعبة مش بتاعته
    expect((await request(app).post("/api/uploads").set(auth(mona)).send({ filename: "x.pdf", size: 100, purpose: "lesson", sectionId: w.A })).status).toBe(403);
    expect((await request(app).post("/api/uploads").set(auth(t1)).send({ filename: "x.pdf", size: 100, purpose: "submission", sectionId: w.A })).status).toBe(403);
    expect((await request(app).post("/api/uploads").set(auth(await w.login("t2@x.test"))).send({ filename: "x.pdf", size: 100, purpose: "lesson", sectionId: w.A })).status).toBe(404);
    // سقف المساحة
    await prisma.platformSetting.delete({ where: { key: "files.maxUploadMb" } });
    await prisma.license.upsert({ where: { orgId: w.o.orgId }, update: { storageMb: 1 }, create: { orgId: w.o.orgId, plan: "t", features: [], storageMb: 1 } });
    const quota = await uploadFile(t1, w.A, "lesson", "كبير.pdf", PDF(1024 * 1024 + 10));
    expect([quota.done!.status, quota.done!.body.error.code]).toEqual([413, "storage_quota_exceeded"]);
    expect(await prisma.fileObject.count({ where: { filename: "كبير.pdf" } })).toBe(0);
  });

  it("إكمال الرفع تكرارًا آمن، والغاؤه بيمسح الأجزاء، وتنضيف الأجزاء المتروكة بعد 24 ساعة، ورفع غيرك مرفوض", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test");
    const up = await uploadFile(t1, w.A, "lesson", "a.pdf", PDF());
    const again = await request(app).post(`/api/uploads/${up.id}/complete`).set(auth(t1)).send({});
    expect(again.body).toMatchObject({ ok: true, replay: true, result: { fileId: up.fileId } });
    expect(await prisma.fileObject.count({ where: { filename: "a.pdf" } })).toBe(1);
    const init = await request(app).post("/api/uploads").set(auth(t1)).send({ filename: "b.pdf", size: 100, purpose: "lesson", sectionId: w.A });
    await request(app).put(`/api/uploads/${init.body.id}/chunks/0`).set(auth(t1)).set("content-type", "application/octet-stream").send(PDF().subarray(0, 100));
    const dir = path.join(process.env.UPLOAD_DIR!, "tmp", init.body.id);
    expect(fs.existsSync(dir)).toBe(true);
    // مستخدم تاني مبيلمسش رفعك
    expect((await request(app).put(`/api/uploads/${init.body.id}/chunks/0`).set(auth(w.o.token)).set("content-type", "application/octet-stream").send(Buffer.alloc(100))).status).toBe(404);
    expect(await cleanupUploads(new Date())).toBe(0); // لسه جديد
    expect(await cleanupUploads(new Date(Date.now() + 25 * 3600e3))).toBe(1);
    expect(fs.existsSync(dir)).toBe(false);
    expect((await prisma.upload.findUniqueOrThrow({ where: { id: init.body.id } })).status).toBe("aborted");
    // إلغاء يدوي
    const init2 = await request(app).post("/api/uploads").set(auth(t1)).send({ filename: "c.pdf", size: 100, purpose: "lesson", sectionId: w.A });
    expect((await request(app).delete(`/api/uploads/${init2.body.id}`).set(auth(t1))).body).toEqual({ ok: true });
    expect((await request(app).put(`/api/uploads/${init2.body.id}/chunks/0`).set(auth(t1)).set("content-type", "application/octet-stream").send(Buffer.alloc(100))).body.error.code).toBe("upload_closed");
  });
});
