import argon2 from "argon2";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { authenticator } from "otplib";
import { ACCESS_TTL_SEC, jwtSecret, signingSecret } from "./config";

export const hashPassword = (pw: string) => argon2.hash(pw);
export const verifyPassword = (hash: string, pw: string) => argon2.verify(hash, pw).catch(() => false);
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export const randomToken = () => crypto.randomBytes(32).toString("base64url");

export type AuthClaims = { sub: string; kind: "user" | "owner" | "owner_setup" };
export const signAccess = (c: AuthClaims) =>
  jwt.sign(c, jwtSecret(), { expiresIn: ACCESS_TTL_SEC, algorithm: "HS256" });
export const verifyAccess = (t: string): AuthClaims =>
  jwt.verify(t, jwtSecret(), { algorithms: ["HS256"] }) as AuthClaims;

// سماح بخطوة (30 ثانية) قبل وبعد: ساعة الموبايل ممكن تكون متأخرة شوية
authenticator.options = { window: 1 };
export const newTotpSecret = () => authenticator.generateSecret();
export const checkTotp = (secret: string, code: string) => {
  try { return authenticator.check(code, secret); } catch { return false; }
};

// حماية من حقن الصيغ في CSV (= + - @)
export const csvSafe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

// توكن الخدمة: svc_<id>.<secret>. مفتاح التوقيع بيتشتق من سر السيرفر، فمفيش سر قابل للاسترجاع في القاعدة.
export const signingKeyFor = (tokenId: string) =>
  crypto.createHmac("sha256", signingSecret()).update("owner-cmd:" + tokenId).digest("hex");
export const hmacHex = (key: string, data: string) => crypto.createHmac("sha256", key).update(data).digest("hex");
export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// كود المؤسسة: 8 حروف من غير الملتبس (0/O و1/I)، بيتكتب بسهولة على الموبايل
export const newOrgCode = () => {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.randomBytes(8), (b) => alphabet[b % alphabet.length]).join("");
};
