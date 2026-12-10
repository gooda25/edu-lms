import request from "supertest";
import { createApp } from "../src/app";
import { prisma } from "../src/core/db";
import { hashPassword } from "../src/core/security";

export const app = createApp();
export const OWNER = { email: "owner@test.local", password: "owner-pass-12345" };

export async function ownerToken() {
  await prisma.platformAdmin.upsert({
    where: { email: OWNER.email },
    update: {},
    create: { email: OWNER.email, name: "o", passwordHash: await hashPassword(OWNER.password) },
  });
  const r = await request(app).post("/owner/login").send(OWNER);
  return r.body.accessToken as string;
}

export async function makeOrg(name: string, adminEmail: string) {
  const tok = await ownerToken();
  const r = await request(app).post("/owner/orgs").set("Authorization", `Bearer ${tok}`)
    .send({ name: "Org " + name, adminEmail, adminName: "Admin " + name });
  if (r.status !== 201) throw new Error("makeOrg failed " + JSON.stringify(r.body));
  const login = await request(app).post("/auth/login").send({ orgId: r.body.orgId, email: adminEmail, password: r.body.initialPassword });
  return { orgId: r.body.orgId as string, schoolId: r.body.schoolId as string, token: login.body.accessToken as string, refresh: login.body.refreshToken as string, password: r.body.initialPassword as string, adminEmail };
}

export const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

export async function makeUser(admin: { token: string }, email: string, roleKey: string, schoolId: string | null) {
  const r = await request(app).post("/admin/users").set(auth(admin.token)).send({ email, name: "User " + email, roleKey, schoolId });
  if (r.status !== 201) throw new Error("makeUser failed " + JSON.stringify(r.body));
  return { id: r.body.user.id as string, password: r.body.initialPassword as string };
}

export async function loginAs(orgId: string, email: string, password: string) {
  const r = await request(app).post("/auth/login").send({ orgId, email, password });
  return r.body.accessToken as string;
}
