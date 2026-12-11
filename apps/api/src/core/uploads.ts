import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { Request } from "express";
import { prisma } from "./db";
import { getSetting } from "./settings";
import { signingSecret } from "./config";
import { sniffType, safeFilename } from "./sniff";
import { wouldExceedStorage } from "./files";

export const CHUNK_SIZE = 3 * 1024 * 1024; // 3 ميجا (الـproxy بيقطع بعد حوالي دقيقة)
export const root = () => process.env.UPLOAD_DIR ?? "uploads";
export const tmpDir = (id: string) => path.join(root(), "tmp", id);

export async function limitsMb() {
  const submission = await getSetting<number>("files.maxSubmissionMb", 25);
  return { lesson: await getSetting<number>("files.maxUploadMb", 200), submission, feedback: submission, lostfound: await getSetting<number>("files.maxLostFoundMb", 15), magazine: await getSetting<number>("files.maxMagazineMb", 100) };
}

export const chunkCount = (size: number, chunk = CHUNK_SIZE) => Math.ceil(size / chunk);

// تجميع الأجزاء في ملف نهائي من غير تحميله كله في الذاكرة، وبيحسب sha256
export async function assemble(uploadId: string, count: number, finalPath: string) {
  await fsp.mkdir(path.dirname(finalPath), { recursive: true });
  const hash = crypto.createHash("sha256");
  const out = fs.createWriteStream(finalPath, { flags: "wx" });
  let total = 0;
  let head = Buffer.alloc(0);
  for (let i = 0; i < count; i++) {
    const buf = await fsp.readFile(path.join(tmpDir(uploadId), String(i)));
    if (i === 0) head = buf.subarray(0, 1024);
    total += buf.length; hash.update(buf);
    if (!out.write(buf)) await new Promise<void>((r) => out.once("drain", () => r()));
  }
  await new Promise<void>((res, rej) => { out.end(() => res()); out.on("error", rej); });
  return { sha256: hash.digest("hex"), total, head };
}

export async function finalize(req: Request, up: { id: string; orgId: string; schoolId: string; userId: string; filename: string; sizeBytes: number; purpose: string }, count: number) {
  const missing: number[] = [];
  let sum = 0;
  for (let i = 0; i < count; i++) {
    try { sum += (await fsp.stat(path.join(tmpDir(up.id), String(i)))).size; } catch { missing.push(i); }
  }
  if (missing.length) return { error: "missing_chunks" as const, missing };
  if (sum !== up.sizeBytes) return { error: "size_mismatch" as const, missing: [] };
  const first = await fsp.readFile(path.join(tmpDir(up.id), "0"));
  const type = sniffType(first, up.filename);
  if (!type) return { error: "unsupported_type" as const, missing: [] };
  // التعليق الصوتي: صوت بس (أو حاوية mp4/webm اللي بيطلّعها المتصفح للتسجيل الصوتي)
  if (up.purpose === "feedback" && !["audio", "video"].includes(type.family)) return { error: "unsupported_type" as const, missing: [] };
  // المفقودات: صور بس. المجلة: صور وفيديو.
  if (up.purpose === "lostfound" && type.family !== "image") return { error: "unsupported_type" as const, missing: [] };
  if (up.purpose === "magazine" && !["image", "video"].includes(type.family)) return { error: "unsupported_type" as const, missing: [] };
  if (up.purpose === "submission" && type.family === "audio") return { error: "unsupported_type" as const, missing: [] };
  if (await wouldExceedStorage(up.orgId, up.sizeBytes)) return { error: "quota" as const, missing: [] };
  const fileId = crypto.randomUUID();
  const rel = path.join(up.orgId, up.schoolId, fileId); // فولدر باسم المدرسة ومعرّف عشوائي (من غير مدخلات المستخدم)
  const a = await assemble(up.id, count, path.join(root(), rel));
  const file = await prisma.fileObject.create({ data: { id: fileId, orgId: up.orgId, schoolId: up.schoolId, path: rel, mime: type.mime, sizeBytes: a.total, sha256: a.sha256, createdBy: up.userId, filename: safeFilename(up.filename), purpose: up.purpose } });
  await prisma.upload.update({ where: { id: up.id }, data: { status: "complete", fileId } });
  await fsp.rm(tmpDir(up.id), { recursive: true, force: true });
  return { file };
}

// أجزاء متروكة (رفع اتقطع): بتتمسح بعد 24 ساعة
export async function cleanupUploads(now = new Date(), olderThanHours = 24) {
  const old = await prisma.upload.findMany({ where: { status: "open", createdAt: { lt: new Date(now.getTime() - olderThanHours * 3600e3) } }, select: { id: true } });
  for (const u of old) await fsp.rm(tmpDir(u.id), { recursive: true, force: true });
  await prisma.upload.updateMany({ where: { id: { in: old.map((o) => o.id) } }, data: { status: "aborted" } });
  return old.length;
}

// رابط تنزيل موقّع قصير العمر مربوط بالمستخدم (الـ<video> مبيبعتش ترويسة Authorization)
export const linkSig = (fileId: string, userId: string, exp: number) => crypto.createHmac("sha256", signingSecret()).update(`file-link:${fileId}:${userId}:${exp}`).digest("hex");
export function verifyLink(fileId: string, userId: string, exp: number, sig: string) {
  if (!Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  const a = Buffer.from(linkSig(fileId, userId, exp)), b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// مسح ملف مخزّن (حق الحذف): بنمسح الملف من القرص والسطر، ومبنطلعش برّه فولدر الرفع
export async function removeStoredFile(file: { id: string; path: string }) {
  const full = path.resolve(root(), file.path);
  if (full.startsWith(path.resolve(root()) + path.sep)) await fsp.rm(full, { force: true });
  await prisma.fileObject.deleteMany({ where: { id: file.id } });
}
