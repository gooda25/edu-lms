import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Router, type Request } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError, resolveSchoolId, scopeSchoolIds } from "../core/middleware";
import { canEditMagazine, canManageLostFound } from "../services/schoolRoles";
import { CHUNK_SIZE, chunkCount, cleanupUploads, finalize, limitsMb, linkSig, root, tmpDir, verifyLink } from "../core/uploads";
import { courseAccess, visibleTo } from "../services/courseAccess";

const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const nf = () => new HttpError(404, "not_found", "غير موجود", "Not found");

// ---------- رفع على أجزاء ----------
export const uploadsRouter = Router();
uploadsRouter.use(authUser);

uploadsRouter.post("/", wrap(async (req, res) => {
  const b = z.object({ filename: z.string().min(1).max(200), size: z.number().int().positive(), purpose: z.enum(["lesson", "submission", "feedback", "lostfound", "magazine"]), sectionId: z.string().optional(), schoolId: z.string().optional() }).parse(req.body);
  let schoolId: string, sectionId: string | null = null;
  if (b.purpose === "lostfound" || b.purpose === "magazine") {
    // رفع على مستوى المدرسة (مش شعبة): المدير أو المسؤول المعيّن فقط، والمدرسة جوه نطاقه
    const allowed = b.purpose === "lostfound" ? await canManageLostFound(req) : await canEditMagazine(req);
    if (!allowed) throw new HttpError(403, "permission_denied", "ليس لديك صلاحية", "Permission denied");
    schoolId = await resolveSchoolId(req, b.schoolId);
  } else {
    if (!b.sectionId) throw new HttpError(400, "section_required", "الشعبة مطلوبة", "Section is required");
    const ctx = await courseAccess(req, b.sectionId);
    // الدرس: المحرر بس. التسليم: الطالب بس (التسليم نفسه بيتفحص عند الإرسال).
    if (b.purpose === "lesson" && ctx.role !== "editor") throw new HttpError(403, "permission_denied", "ليس لديك صلاحية", "Permission denied");
    if (b.purpose === "feedback" && ctx.role !== "editor" && ctx.role !== "grader") throw new HttpError(403, "permission_denied", "ليس لديك صلاحية", "Permission denied");
    if (b.purpose === "submission" && ctx.role !== "student") throw new HttpError(403, "permission_denied", "ليس لديك صلاحية", "Permission denied");
    schoolId = ctx.section.schoolId; sectionId = b.sectionId;
  }
  const lim = (await limitsMb())[b.purpose];
  if (b.size > lim * 1024 * 1024) throw new HttpError(413, "file_too_large", `الحد الأقصى ${lim} ميجا`, `Maximum size is ${lim} MB`);
  if ((await prisma.upload.count({ where: { userId: req.user.id, status: "open" } })) >= 10) throw new HttpError(429, "too_many_uploads", "رفعات مفتوحة كتير، أكملها أو الغها", "Too many open uploads");
  const up = await prisma.upload.create({ data: { orgId: req.user.orgId, schoolId, userId: req.user.id, sectionId, purpose: b.purpose, filename: b.filename, sizeBytes: b.size, chunkSize: CHUNK_SIZE } });
  res.status(201).json({ id: up.id, chunkSize: CHUNK_SIZE, chunks: chunkCount(b.size) });
}));

async function mine(req: any) {
  const up = await prisma.upload.findFirst({ where: { id: req.params.id, userId: req.user.id, orgId: req.user.orgId } });
  if (!up) throw nf();
  return up;
}

async function readChunk(req: Request): Promise<Buffer> {
  const chunks: Buffer[] = []; let n = 0;
  for await (const c of req) { n += (c as Buffer).length; if (n > CHUNK_SIZE) throw new HttpError(413, "chunk_too_large", "الجزء أكبر من الحد", "Chunk too large"); chunks.push(c as Buffer); }
  return Buffer.concat(chunks);
}

uploadsRouter.put("/:id/chunks/:n", wrap(async (req, res) => {
  const up = await mine(req);
  const n = Number(req.params.n), total = chunkCount(up.sizeBytes);
  if (up.status !== "open") throw new HttpError(409, "upload_closed", "الرفع مقفول", "Upload is closed");
  if (!Number.isInteger(n) || n < 0 || n >= total) throw new HttpError(400, "invalid_chunk", "رقم الجزء غير صالح", "Invalid chunk number");
  const body = await readChunk(req);
  // كل الأجزاء بحجم ثابت ماعدا الأخير
  const expected = n === total - 1 ? up.sizeBytes - CHUNK_SIZE * (total - 1) : CHUNK_SIZE;
  if (body.length !== expected) throw new HttpError(400, "invalid_chunk", "حجم الجزء غير صحيح", "Invalid chunk size");
  await fsp.mkdir(tmpDir(up.id), { recursive: true });
  await fsp.writeFile(path.join(tmpDir(up.id), String(n)), body);
  res.json({ ok: true });
}));

uploadsRouter.post("/:id/complete", wrap(async (req, res) => {
  const up = await mine(req);
  if (up.status === "complete" && up.fileId) return res.json({ ok: true, replay: true, result: { fileId: up.fileId } });
  if (up.status !== "open") throw new HttpError(409, "upload_closed", "الرفع مقفول", "Upload is closed");
  const r = await finalize(req, up, chunkCount(up.sizeBytes));
  if ("error" in r) {
    const map = { missing_chunks: [400, "الأجزاء ناقصة", "Chunks are missing"], size_mismatch: [400, "الحجم لا يطابق", "Size mismatch"], unsupported_type: [415, "نوع الملف غير مدعوم", "Unsupported file type"], quota: [413, "تجاوزت مساحة التخزين", "Storage quota exceeded"] } as const;
    const err = r.error as keyof typeof map;
    const [status, ar, en] = map[err];
    throw new HttpError(status, err === "quota" ? "storage_quota_exceeded" : err === "unsupported_type" ? "unsupported_file_type" : err, ar, en);
  }
  await audit(req, { action: "file.uploaded", schoolId: up.schoolId, targetType: "FileObject", targetId: r.file.id, meta: { purpose: up.purpose, bytes: r.file.sizeBytes } });
  res.status(201).json({ ok: true, replay: false, result: { fileId: r.file.id, mime: r.file.mime, sizeBytes: r.file.sizeBytes } });
}));

uploadsRouter.delete("/:id", wrap(async (req, res) => {
  const up = await mine(req);
  await fsp.rm(tmpDir(up.id), { recursive: true, force: true });
  if (up.status === "open") await prisma.upload.update({ where: { id: up.id }, data: { status: "aborted" } });
  res.json({ ok: true });
}));

// ---------- تنزيل الملفات ----------
export const filesRouter = Router();

// رابط التنزيل الموقّع بيتحقق من التوقيع بس (من غير جلسة): المستخدم والملف والانتهاء جوه التوقيع
filesRouter.get("/:id/raw", wrap(async (req, res) => {
  const uid = String(req.query.uid ?? ""), exp = Number(req.query.exp), sig = String(req.query.sig ?? "");
  if (!verifyLink(req.params.id, uid, exp, sig)) throw new HttpError(403, "invalid_link", "الرابط غير صالح أو منتهي", "Invalid or expired link");
  const f = await prisma.fileObject.findUnique({ where: { id: req.params.id } });
  if (!f) throw nf();
  const abs = path.join(root(), f.path);
  const size = f.sizeBytes;
  const inline = f.mime.startsWith("image/") || f.mime === "application/pdf" || f.mime.startsWith("video/") || f.mime.startsWith("audio/");
  res.setHeader("content-type", f.mime);
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("accept-ranges", "bytes");
  res.setHeader("cache-control", "private, no-store");
  res.setHeader("content-disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.filename ?? "file")}`);
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.header("range") ?? "");
  if (m) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2] || 0);
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    if (!m[1] && !m[2]) start = NaN;
    if (!Number.isFinite(start) || start < 0 || start >= size || end >= size || end < start) { res.status(416).setHeader("content-range", `bytes */${size}`).end(); return; }
    res.status(206).setHeader("content-range", `bytes ${start}-${end}/${size}`).setHeader("content-length", String(end - start + 1));
    fs.createReadStream(abs, { start, end }).pipe(res);
    return;
  }
  res.setHeader("content-length", String(size));
  fs.createReadStream(abs).pipe(res);
}));

// مين يقدر يقرا الملف: اللي رفعه، الأدمن في نطاقه، أو أي حد له وصول لدرس أو تسليم بيستخدمه
export async function canReadFile(req: Request, f: { id: string; schoolId: string; createdBy: string | null }): Promise<boolean> {
  const u = req.user!;
  if (f.createdBy === u.id) return true;
  if (u.permissions.has("academic.manage") && (await scopeSchoolIds(req)).includes(f.schoolId)) return true;
  // صور المفقودات المعروضة وملفات مقالات المجلة المنشورة: لأي مستخدم جوه نطاق المدرسة (المسودات للي رفعها والإدارة)
  if (!u.schoolId || u.schoolId === f.schoolId) {
    if (await prisma.lostFoundItem.findFirst({ where: { photoFileIds: { has: f.id }, status: "found", schoolId: f.schoolId }, select: { id: true } })) return true;
    if (await prisma.magazinePost.findFirst({ where: { mediaFileIds: { has: f.id }, status: "published", schoolId: f.schoolId }, select: { id: true } })) return true;
  }
  for (const l of await prisma.lesson.findMany({ where: { fileId: f.id }, select: { sectionId: true, publishedAt: true } })) {
    try { if (visibleTo(await courseAccess(req, l.sectionId), l.publishedAt)) return true; } catch { /* مفيش وصول لهذا الدرس */ }
  }
  for (const s of await prisma.submission.findMany({ where: { fileIds: { has: f.id } }, select: { assignment: { select: { sectionId: true } }, studentId: true } })) {
    if (s.studentId === u.id) return true;
    try { const ctx = await courseAccess(req, s.assignment.sectionId); if (ctx.role === "editor" || ctx.role === "grader") return true; if (ctx.role === "guardian" && ctx.childIds.includes(s.studentId)) return true; } catch { /* */ }
  }
  // التعليق الصوتي على تسليم: الطالب (بعد تسليم الدرجة له) وولي الأمر بموافقته، والمعلمين في الشعبة
  for (const s of await prisma.submission.findMany({ where: { feedbackAudioId: f.id }, select: { assignment: { select: { sectionId: true } }, studentId: true, returnedAt: true } })) {
    try {
      const ctx = await courseAccess(req, s.assignment.sectionId);
      if (ctx.role === "editor" || ctx.role === "grader") return true;
      if (s.returnedAt && ((ctx.role === "student" && s.studentId === u.id) || (ctx.role === "guardian" && ctx.childIds.includes(s.studentId)))) return true;
    } catch { /* مفيش وصول */ }
  }
  return false;
}

filesRouter.get("/:id/link", authUser, wrap(async (req, res) => {
  const f = await prisma.fileObject.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!f || !(await canReadFile(req, f))) throw nf();
  const exp = Math.floor(Date.now() / 1000) + 300;
  res.json({ url: `/api/files/${f.id}/raw?uid=${req.user.id}&exp=${exp}&sig=${linkSig(f.id, req.user.id, exp)}`, expiresAt: new Date(exp * 1000).toISOString(), mime: f.mime, filename: f.filename });
}));

export { cleanupUploads };

// رابط ملف للصفحات العامة (من غير جلسة): توقيع بمعرّف "public" وصلاحية ساعة. بيتولّد بس لملف معروض فعلًا في صفحة عامة.
export const publicFileUrl = (fileId: string) => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `/api/files/${fileId}/raw?uid=public&exp=${exp}&sig=${linkSig(fileId, "public", exp)}`;
};
