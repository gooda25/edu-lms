import argon2 from "argon2";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { authenticator } from "otplib";
import { ACCESS_TTL_SEC, jwtSecret } from "./config";

export const hashPassword = (pw: string) => argon2.hash(pw);
export const verifyPassword = (hash: string, pw: string) => argon2.verify(hash, pw).catch(() => false);
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export const randomToken = () => crypto.randomBytes(32).toString("base64url");

export type AuthClaims = { sub: string; kind: "user" | "owner" };
export const signAccess = (c: AuthClaims) =>
  jwt.sign(c, jwtSecret(), { expiresIn: ACCESS_TTL_SEC, algorithm: "HS256" });
export const verifyAccess = (t: string): AuthClaims =>
  jwt.verify(t, jwtSecret(), { algorithms: ["HS256"] }) as AuthClaims;

export const newTotpSecret = () => authenticator.generateSecret();
export const checkTotp = (secret: string, code: string) => {
  try { return authenticator.check(code, secret); } catch { return false; }
};

// حماية من حقن الصيغ في CSV (= + - @)
export const csvSafe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
