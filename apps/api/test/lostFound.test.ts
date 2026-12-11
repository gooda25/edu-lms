import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { _resetLostFoundLimiter } from "../src/routes/lostFound";
import { app, auth } from "./helpers";
import { courseWorld } from "./course-helpers";

const PNG = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 7)]);
const PDF = () => Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(200, 65)]);
beforeEach(() => _resetLostFoundLimiter());

async function up(token: string, schoolId: string, purpose: string, data: Buffer, filename = "a.png") {
  const init = await request(app).post("/api/uploads").set(auth(token)).send({ filename, size: data.length, purpose, schoolId });
  if (init.status !== 201) return { init };
  await request(app).put(`/api/uploads/${init.body.id}/chunks/0`).set(auth(token)).set("content-type", "application/octet-stream").send(data);
  const done = await request(app).post(`/api/uploads/${init.body.id}/complete`).set(auth(token)).send({});
  return { init, done, fileId: done.body?.result?.fileId as string | undefined };
}
const claim = (over = {}) => ({ studentName: "منى أحمد محمد علي", section: "المدرسة", grade: "G4", classroom: "4", lostAt: "الأمس", message: "حقيبتي", ...over });

describe("المفقودات بنسق مكتباتي", () => {
  it("الصلاحيات: المسؤول يكتب، المعلم والطالب لا، والمعلم يبقى معالج لما المسؤول يعيّنه", async () => {
    const w = await courseWorld();
    const sid = w.o.schoolId, admin = w.o.token;
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const body = { title: "زجاجة مياه", schoolId: sid };
    expect((await request(app).post("/api/lost-found").set(auth(mona)).send(body)).status).toBe(403);
    expect((await request(app).post("/api/lost-found").set(auth(t1)).send(body)).status).toBe(403);
    expect((await request(app).post("/api/lost-found").set(auth(admin)).send(body)).status).toBe(201);
    expect((await request(app).get("/api/lost-found/permissions").set(auth(t1))).body.manage).toBe(false);
    // التعيين: المسؤول فقط
    expect((await request(app).put(`/api/lost-found/handlers/${w.users["t1@x.test"]!.id}`).set(auth(t1)).send({ enabled: true })).status).toBe(403);
    expect((await request(app).put(`/api/lost-found/handlers/${w.users["t1@x.test"]!.id}`).set(auth(admin)).send({ enabled: true })).status).toBe(200);
    expect((await request(app).get("/api/lost-found/permissions").set(auth(t1))).body.manage).toBe(true);
    expect((await request(app).post("/api/lost-found").set(auth(t1)).send({ title: "ساعة" })).status).toBe(201); // مدرسة المعلمة تتحدد تلقائيًا
    // مؤسسة تانية مابتشوفش ولا بتعدّل
    const other = await courseWorld();
    const item = await prisma.lostFoundItem.findFirstOrThrow({ where: { orgId: w.o.orgId } });
    expect((await request(app).put(`/api/lost-found/${item.id}`).set(auth(other.o.token)).send({ title: "x" })).status).toBe(404);
  });

  it("صور الغرض: صور بس، تتقرا للمدرسة وهو معروض، وبتختفي بعد التسليم", async () => {
    const w = await courseWorld();
    const sid = w.o.schoolId, admin = w.o.token;
    const mona = await w.login(await w.emailOf("1"));
    expect((await up(admin, sid, "lostfound", PDF(), "a.pdf")).done?.status).toBe(415);
    expect((await up(mona, sid, "lostfound", PNG())).init.status).toBe(403); // الطالب مايرفعش
    const f = await up(admin, sid, "lostfound", PNG());
    expect(f.fileId).toBeTruthy();
    const item = await request(app).post("/api/lost-found").set(auth(admin)).send({ title: "حقيبة", schoolId: sid, photoFileIds: [f.fileId] });
    expect(item.status).toBe(201);
    expect((await request(app).get(`/api/files/${f.fileId}/link`).set(auth(mona))).status).toBe(200);
    // صورة مرفوعة لغرض تاني (مجلة) مايتقبلش كصورة مفقودات
    const m = await up(admin, sid, "magazine", PNG());
    expect((await request(app).post("/api/lost-found").set(auth(admin)).send({ title: "غرض", schoolId: sid, photoFileIds: [m.fileId] })).body.error.code).toBe("file_not_found");
    // بعد التسليم الطالب مايشوفش الصورة
    await request(app).put(`/api/lost-found/${item.body.id}`).set(auth(admin)).send({ status: "returned", returnedToName: "منى أحمد" });
    expect((await request(app).get(`/api/files/${f.fileId}/link`).set(auth(mona))).status).toBe(404);
  });

  it("طلب الاستلام: بيانات إثبات إجبارية، مرة واحدة، والتسليم ذرّي ويقفل باقي الطلبات، والطالب مايشوفش بيانات التسليم", async () => {
    const w = await courseWorld();
    const sid = w.o.schoolId, admin = w.o.token;
    const mona = await w.login(await w.emailOf("1")), laila = await w.login(await w.emailOf("3"));
    const item = (await request(app).post("/api/lost-found").set(auth(admin)).send({ title: "حقيبة زرقاء", schoolId: sid })).body.id;
    expect((await request(app).post(`/api/lost-found/${item}/claim`).set(auth(mona)).send(claim({ studentName: "منى أحمد" }))).body.error.code).toBe("claim_incomplete");
    expect((await request(app).post(`/api/lost-found/${item}/claim`).set(auth(mona)).send(claim())).status).toBe(201);
    expect((await request(app).post(`/api/lost-found/${item}/claim`).set(auth(mona)).send(claim())).body.error.code).toBe("claim_exists");
    expect((await request(app).post(`/api/lost-found/${item}/claim`).set(auth(laila)).send(claim({ studentName: "ليلى حسن محمود سالم" }))).status).toBe(201);
    expect((await request(app).get("/api/lost-found/claims").set(auth(mona))).status).toBe(403);
    const list = await request(app).get("/api/lost-found/claims?status=new").set(auth(admin));
    expect([list.body.items.length, list.body.newCount]).toEqual([2, 2]);
    const first = list.body.items.find((c: any) => c.contactName.startsWith("منى"));
    const [a, b] = await Promise.all([
      request(app).put(`/api/lost-found/claims/${first.id}/deliver`).set(auth(admin)),
      request(app).put(`/api/lost-found/claims/${list.body.items.find((c: any) => c.contactName.startsWith("ليلى")).id}/deliver`).set(auth(admin)),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]); // غرض واحد مايتسلّمش مرتين
    const after = await prisma.lostFoundClaim.findMany({ where: { itemId: item } });
    expect(after.map((c) => c.status).sort()).toEqual(["closed", "done"]);
    // الطالب مابيشوفش المسلّم، وبيانات الأسماء مش بتتسرّب في القايمة
    expect((await request(app).get("/api/lost-found").set(auth(mona))).body.items).toHaveLength(0);
    const seen = (await request(app).get("/api/lost-found?status=returned").set(auth(admin))).body.items[0];
    expect(seen.returnedToName).toBeTruthy();
    // إعادة الغرض للعرض
    await request(app).post(`/api/lost-found/${item}/reopen`).set(auth(admin));
    const s = (await request(app).get("/api/lost-found").set(auth(mona))).body.items[0];
    expect(s).not.toHaveProperty("createdByName");
    expect(s).not.toHaveProperty("returnedToName");
  });

  it("الرابط العام: مقفول افتراضيًا، أقل بيانات، حماية البوت والتكرار، والتجديد يبطّل القديم", async () => {
    const w = await courseWorld();
    const sid = w.o.schoolId, admin = w.o.token;
    const t1 = await w.login("t1@x.test");
    const f = await up(admin, sid, "lostfound", PNG());
    const item = (await request(app).post("/api/lost-found").set(auth(admin)).send({ title: "نظارة", description: "سوداء", schoolId: sid, photoFileIds: [f.fileId] })).body.id;
    expect((await request(app).get(`/api/lost-found/settings?schoolId=${sid}`).set(auth(t1))).status).toBe(403);
    const off = await request(app).get(`/api/lost-found/settings?schoolId=${sid}`).set(auth(admin));
    expect([off.body.enabled, off.body.token]).toEqual([false, null]);
    expect((await request(app).get("/api/lost-found/public/" + "a".repeat(32))).status).toBe(404);
    const on = await request(app).put(`/api/lost-found/settings?schoolId=${sid}`).set(auth(admin)).send({ enabled: true });
    const token = on.body.token as string;
    expect(token).toMatch(/^[a-f0-9]{32}$/);
    const pub = await request(app).get(`/api/lost-found/public/${token}`);
    expect(pub.status).toBe(200);
    expect(pub.headers["x-robots-tag"]).toContain("noindex");
    expect(Object.keys(pub.body.items[0]).sort()).toEqual(["createdAt", "description", "foundDate", "foundPlace", "id", "photos", "title"]);
    // الصورة بتتحمّل من الرابط الموقّع من غير دخول
    expect((await request(app).get(pub.body.items[0].photos[0])).status).toBe(200);
    // ملف غير معروض مايطلعش من الرابط العام
    expect((await request(app).get(`/api/files/${f.fileId}/raw?uid=public&exp=1&sig=bad`)).status).toBe(403);
    // طلب عام
    const pc = (over = {}) => request(app).post(`/api/lost-found/public/${token}/claim/${item}`).send(claim({ guardianName: "أحمد", contact: "01000000000", ...over }));
    expect((await pc({ guardianName: "" })).body.error.code).toBe("claim_incomplete");
    expect((await pc({ website: "http://spam" })).status).toBe(200); // بوت: نجاح وهمي من غير حفظ
    expect(await prisma.lostFoundClaim.count()).toBe(0);
    expect((await pc()).status).toBe(201);
    // السقف: 5 محاولات كل 15 دقيقة (ومنها المحاولات اللي اترفضت)
    const codes: number[] = []; for (let i = 0; i < 4; i++) codes.push((await pc()).status);
    expect(codes.at(-1)).toBe(429);
    // تجديد التوكن يبطّل القديم، والقفل يقفل
    const nw = await request(app).put(`/api/lost-found/settings?schoolId=${sid}`).set(auth(admin)).send({ regenerate: true });
    expect(nw.body.token).not.toBe(token);
    expect((await request(app).get(`/api/lost-found/public/${token}`)).status).toBe(404);
    await request(app).put(`/api/lost-found/settings?schoolId=${sid}`).set(auth(admin)).send({ enabled: false });
    expect((await request(app).get(`/api/lost-found/public/${nw.body.token}`)).status).toBe(404);
  });
});
