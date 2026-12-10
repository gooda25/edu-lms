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

export const STRONG = "Strong-pass-12345";
const native = { "x-client": "native" };

// بيعدّي على تغيير كلمة المرور المؤقتة (إجباري) ويرجّع جلسة نشطة
async function activate(orgId: string, email: string, tempPassword: string) {
  const first = await request(app).post("/api/auth/login").set(native).send({ orgId, email, password: tempPassword });
  const ch = await request(app).post("/api/auth/change-password").set(auth(first.body.accessToken)).set(native).send({ current: tempPassword, next: STRONG });
  if (ch.status !== 200) throw new Error("activate failed " + JSON.stringify(ch.body));
  return { token: ch.body.accessToken as string, refresh: ch.body.refreshToken as string };
}

export async function makeOrg(name: string, adminEmail: string) {
  const tok = await ownerToken();
  const r = await request(app).post("/api/owner/panel/orgs").set("Authorization", `Bearer ${tok}`)
    .send({ name: "Org " + name, adminEmail, adminName: "Admin " + name });
  if (r.status !== 201) throw new Error("makeOrg failed " + JSON.stringify(r.body));
  const a = await activate(r.body.orgId, adminEmail, r.body.initialPassword);
  return { orgId: r.body.orgId as string, code: r.body.code as string, schoolId: r.body.schoolId as string, token: a.token, refresh: a.refresh, password: STRONG, adminEmail, tempPassword: r.body.initialPassword as string };
}

export const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

export async function makeUser(admin: { token: string }, email: string, roleKey: string, schoolId: string | null) {
  const r = await request(app).post("/api/admin/users").set(auth(admin.token)).send({ email, name: "User " + email, roleKey, schoolId });
  if (r.status !== 201) throw new Error("makeUser failed " + JSON.stringify(r.body));
  return { id: r.body.user.id as string, password: r.body.initialPassword as string };
}

// الدخول بكلمة المرور المؤقتة ثم تغييرها، وبيرجّع التوكن
export async function loginAs(orgId: string, email: string, password: string) {
  return (await activate(orgId, email, password)).token;
}
