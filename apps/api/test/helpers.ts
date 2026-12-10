import { authenticator } from "otplib";
import request from "supertest";
import { createApp } from "../src/app";
import { prisma } from "../src/core/db";
import { hashPassword } from "../src/core/security";

export const app = createApp();
export const OWNER = { email: "owner@test.local", password: "owner-pass-12345" };

// المالك: 2FA إجباري، فبنعدّي على إعداده أول مرة وبنفضل نستخدم نفس السر
let ownerSecret: string | null = null;
export async function ownerToken() {
  await prisma.platformAdmin.upsert({
    where: { email: OWNER.email },
    update: {},
    create: { email: OWNER.email, name: "o", passwordHash: await hashPassword(OWNER.password) },
  });
  const login = (totp?: string) => request(app).post("/api/owner/panel/login").send({ ...OWNER, totp });
  let r = await login();
  if (r.body.setupRequired) {
    const setup = await request(app).post("/api/owner/panel/2fa/setup").set("Authorization", `Bearer ${r.body.setupToken}`);
    ownerSecret = setup.body.secret;
    await request(app).post("/api/owner/panel/2fa/enable").set("Authorization", `Bearer ${r.body.setupToken}`).send({ code: authenticator.generate(ownerSecret!) });
  }
  r = await login(authenticator.generate(ownerSecret!));
  return r.body.accessToken as string;
}

export async function makeOrg(name: string, adminEmail: string) {
  const tok = await ownerToken();
  const r = await request(app).post("/api/owner/panel/orgs").set("Authorization", `Bearer ${tok}`)
    .send({ name: "Org " + name, adminEmail, adminName: "Admin " + name });
  if (r.status !== 201) throw new Error("makeOrg failed " + JSON.stringify(r.body));
  const login = await request(app).post("/api/auth/login").send({ orgId: r.body.orgId, email: adminEmail, password: r.body.initialPassword });
  return { orgId: r.body.orgId as string, schoolId: r.body.schoolId as string, token: login.body.accessToken as string, refresh: login.body.refreshToken as string, password: r.body.initialPassword as string, adminEmail };
}

export const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

export async function makeUser(admin: { token: string }, email: string, roleKey: string, schoolId: string | null) {
  const r = await request(app).post("/api/admin/users").set(auth(admin.token)).send({ email, name: "User " + email, roleKey, schoolId });
  if (r.status !== 201) throw new Error("makeUser failed " + JSON.stringify(r.body));
  return { id: r.body.user.id as string, password: r.body.initialPassword as string };
}

export async function loginAs(orgId: string, email: string, password: string) {
  const r = await request(app).post("/api/auth/login").send({ orgId, email, password });
  return r.body.accessToken as string;
}
