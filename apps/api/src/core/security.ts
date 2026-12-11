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
export const signAccess = (c: AuthClaims, ttlSec: number = ACCESS_TTL_SEC) =>
  jwt.sign(c, jwtSecret(), { expiresIn: ttlSec, algorithm: "HS256" });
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

// توقيع الطلبات بين المنتجات وللوحة الأم (NAMING.md): HMAC-SHA256 على "{timestamp}.{METHOD}.{path}.{rawBody}"
// والوقت Unix ثواني، والمسار من غير query، وسماح ±5 دقايق.
export const signRequest = (key: string, p: { timestamp: string | number; method: string; path: string; rawBody: string }) =>
  "sha256=" + hmacHex(key, `${p.timestamp}.${p.method.toUpperCase()}.${p.path}.${p.rawBody}`);

export function verifyRequest(key: string, p: { timestamp: string; method: string; path: string; rawBody: string; signature: string; nowSec?: number }): boolean {
  if (!/^\d{9,12}$/.test(p.timestamp)) return false;
  if (Math.abs((p.nowSec ?? Date.now() / 1000) - Number(p.timestamp)) > 300) return false;
  return safeEqual(signRequest(key, p), p.signature);
}

// مفتاح توقيع Webhook بين المنتجات: id = معرّف الربط (product_links.id)
export const integrationWebhookKey = (linkId: string) => crypto.createHmac("sha256", signingSecret()).update("integration-webhook:" + linkId).digest("hex");
