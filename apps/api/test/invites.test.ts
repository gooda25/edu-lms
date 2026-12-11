import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth, STRONG } from "./helpers";
import { courseWorld } from "./course-helpers";

const linkToken = (link: string) => new URL(link).searchParams.get("token")!;

describe("رابط الدعوة لأول دخول", () => {
  it("الأدمن يولّد رابط، ولي الأمر يختار كلمة سره ويدخل، والرابط يشتغل مرة واحدة", async () => {
    const w = await courseWorld();
    const dad = w.users["dad@x.test"]!;
    const r = await request(app).post(`/api/admin/users/${dad.id}/invite`).set(auth(w.o.token)).send({});
    expect(r.status).toBe(200);
    expect(r.body.link).toContain(`org=${w.o.code}`);
    const token = linkToken(r.body.link);
    // بيتحفظ مهشّر مش خام
    expect(await prisma.passwordReset.count({ where: { userId: dad.id, tokenHash: token } })).toBe(0);
    const set = await request(app).post("/api/auth/reset").send({ token, password: "Parent-chosen-pass-1" });
    expect(set.status).toBe(200);
    const login = await request(app).post("/api/auth/login").send({ orgId: w.o.code, email: "dad@x.test", password: "Parent-chosen-pass-1" });
    expect(login.status).toBe(200);
    expect(login.body.mustChangePassword).toBeFalsy();
    expect((await request(app).post("/api/auth/reset").send({ token, password: STRONG })).status).toBe(400);
    expect(await prisma.auditLog.count({ where: { action: "user.invited", targetId: dad.id } })).toBe(1);
  });

  it("دعوة جديدة تلغي القديمة، والإرسال بالبريد يتسجّل في محرك الإشعارات", async () => {
    const w = await courseWorld();
    const dad = w.users["dad@x.test"]!;
    const a = await request(app).post(`/api/admin/users/${dad.id}/invite`).set(auth(w.o.token)).send({});
    const b = await request(app).post(`/api/admin/users/${dad.id}/invite`).set(auth(w.o.token)).send({ send: true });
    expect((await request(app).post("/api/auth/reset").send({ token: linkToken(a.body.link), password: STRONG })).status).toBe(400);
    const n = await prisma.notification.findFirst({ where: { recipientId: dad.id, type: "account.invite" } });
    expect(n).toBeTruthy();
    expect((await request(app).post("/api/auth/reset").send({ token: linkToken(b.body.link), password: STRONG })).status).toBe(200);
  });

  it("الصلاحيات: غير الأدمن ممنوع، ومستخدم مؤسسة تانية 404، والدفعة تتخطى المش مسموح", async () => {
    const w = await courseWorld();
    const w2 = await courseWorld();
    const t1 = await w.login("t1@x.test");
    expect((await request(app).post(`/api/admin/users/${w.users["dad@x.test"]!.id}/invite`).set(auth(t1)).send({})).status).toBe(403);
    expect((await request(app).post(`/api/admin/users/${w2.users["dad@x.test"]!.id}/invite`).set(auth(w.o.token)).send({})).status).toBe(404);
    const bulk = await request(app).post("/api/admin/invites").set(auth(w.o.token)).send({ userIds: [w.users["dad@x.test"]!.id, w2.users["dad@x.test"]!.id, "nope"] });
    expect(bulk.status).toBe(200);
    expect(bulk.body.items).toHaveLength(1);
    expect(bulk.body.skipped).toBe(2);
    expect((await request(app).post("/api/admin/invites").set(auth(w.o.token)).send({ userIds: [] })).status).toBe(400);
  });
});
