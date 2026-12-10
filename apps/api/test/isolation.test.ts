import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { app, auth, loginAs, makeOrg, makeUser, ownerToken } from "./helpers";

// فحص العزل (BOLA/BFLA): بيتشغّل مع أي تغيير في الأذونات
describe("عزل المؤسسات والفروع", () => {
  it("مؤسسة A مش بتشوف ولا بتعدّل حاجة في B", async () => {
    const a = await makeOrg("A", "a@a.test");
    const b = await makeOrg("B", "b@b.test");
    const bUser = await makeUser(b, "u@b.test", "school_admin", b.schoolId);

    const list = await request(app).get("/api/admin/users").set(auth(a.token));
    expect(list.body.items.map((u: any) => u.orgId)).toEqual([a.orgId]);

    expect((await request(app).get(`/api/admin/users?schoolId=${b.schoolId}`).set(auth(a.token))).status).toBe(403);
    expect((await request(app).post(`/api/admin/users/${bUser.id}/suspend`).set(auth(a.token))).status).toBe(403);
    expect((await prisma.user.findUnique({ where: { id: bUser.id } }))?.status).toBe("active");

    const viaBranchHeader = await request(app).post("/api/admin/files").set(auth(a.token)).set("x-branch-id", b.schoolId).set("content-type", "application/pdf").send(Buffer.from("%PDF-1.4 x"));
    expect(viaBranchHeader.status).toBe(403);

    const create = await request(app).post("/api/admin/users").set(auth(a.token)).send({ email: "x@a.test", name: "xx", roleKey: "school_admin", schoolId: b.schoolId });
    expect(create.status).toBe(403);

    const aud = await request(app).get("/api/admin/audit").set(auth(a.token));
    expect(aud.body.items.every((e: any) => e.orgId === a.orgId)).toBe(true);
  });

  it("مدير فرع مقيّد بفرعه جوه نفس المؤسسة", async () => {
    const a = await makeOrg("A", "a@a.test");
    const s2 = await request(app).post("/api/admin/schools").set(auth(a.token)).send({ name: "فرع 2" });
    const br1 = await makeUser(a, "m1@a.test", "school_admin", a.schoolId);
    const br2 = await makeUser(a, "m2@a.test", "school_admin", s2.body.id);
    const t1 = await loginAs(a.orgId, "m1@a.test", br1.password);

    const seen = await request(app).get("/api/admin/users").set(auth(t1));
    expect(seen.body.items.every((u: any) => u.schoolId === a.schoolId)).toBe(true);
    expect((await request(app).post(`/api/admin/users/${br2.id}/suspend`).set(auth(t1))).status).toBe(403);
    expect((await request(app).post("/api/admin/schools").set(auth(t1)).send({ name: "x1" })).status).toBe(403);
    // مدير فرع مينفعش ينشئ مستخدم مستوى مؤسسة أو في فرع تاني
    expect((await request(app).post("/api/admin/users").set(auth(t1)).send({ email: "n@a.test", name: "nn", roleKey: "school_admin", schoolId: s2.body.id })).status).toBe(403);
    // ولا يدّي دور org_admin (تصعيد صلاحيات)
    expect((await request(app).post("/api/admin/users").set(auth(t1)).send({ email: "n2@a.test", name: "nn", roleKey: "org_admin" })).status).toBe(403);
    // ولا يوقف نفسه ولا مدير المؤسسة
    const orgAdmin = await prisma.user.findFirst({ where: { orgId: a.orgId, schoolId: null } });
    expect((await request(app).post(`/api/admin/users/${orgAdmin!.id}/suspend`).set(auth(t1))).status).toBe(403);
  });

  it("توكن مستخدم مش بيفتح لوحة المالك والعكس", async () => {
    const a = await makeOrg("A", "a@a.test");
    expect((await request(app).get("/api/owner/panel/orgs").set(auth(a.token))).status).toBe(403);
    const ot = await ownerToken();
    expect((await request(app).get("/api/admin/users").set(auth(ot))).status).toBe(403);
    expect((await request(app).get("/api/owner/panel/orgs")).status).toBe(401);
  });

  it("طلب بدون صلاحية مرفوض", async () => {
    const a = await makeOrg("A", "a@a.test");
    await prisma.role.create({ data: { orgId: a.orgId, key: "viewer", name: "v", permissions: [] } });
    const v = await makeUser(a, "v@a.test", "viewer", a.schoolId);
    const t = await loginAs(a.orgId, "v@a.test", v.password);
    expect((await request(app).get("/api/admin/users").set(auth(t))).status).toBe(403);
  });
});

describe("سجل التدقيق", () => {
  it("لا يتعدّل ولا يتمسح", async () => {
    await makeOrg("A", "a@a.test");
    const row = await prisma.auditLog.findFirst();
    expect(row).not.toBeNull();
    await expect(prisma.auditLog.update({ where: { id: row!.id }, data: { action: "x" } })).rejects.toThrow();
    await expect(prisma.auditLog.delete({ where: { id: row!.id } })).rejects.toThrow();
  });
});
