import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Request } from "express";
import { t } from "@lms/shared";
import { prisma } from "./db";
import { HttpError } from "./middleware";
import { sniffType } from "./sniff";

const MAX_UPLOAD = 25 * 1024 * 1024; // الرفع الأكبر على أجزاء (مرحلة المحتوى)

// الرفع الصغير للإدارة: pdf وصور بس (الرفع الكبير والفيديو على أجزاء في uploads.ts)
function sniff(buf: Buffer): string | null {
  const t = sniffType(buf);
  return t && (t.family === "pdf" || t.family === "image") ? t.mime : null;
}

async function readBody(req: Request): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_UPLOAD) throw new HttpError(413, "file_too_large", "الملف كبير", "File too large");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

export async function wouldExceedStorage(orgId: string, extraBytes: number): Promise<boolean> {
  const lic = await prisma.license.findUnique({ where: { orgId } });
  if (!lic?.storageMb) return false; // مفيش سقف محدد
  const used = await prisma.fileObject.aggregate({ where: { orgId }, _sum: { sizeBytes: true } });
  return (used._sum.sizeBytes ?? 0) + extraBytes > lic.storageMb * 1024 * 1024;
}

export async function saveUpload(req: Request, schoolId: string) {
  const buf = await readBody(req);
  const mime = sniff(buf);
  if (!mime) throw new HttpError(415, "unsupported_file_type", "نوع الملف غير مدعوم", "Unsupported file type");
  const orgId = req.user!.orgId;
  if (await wouldExceedStorage(orgId, buf.length))
    throw new HttpError(413, "storage_quota_exceeded", "تجاوزت مساحة التخزين", "Storage quota exceeded");
  const id = crypto.randomUUID();
  // فولدر باسم المدرسة (المعرّف مش اسم من المستخدم عشان ما يبقاش فيه path traversal)
  const rel = path.join(orgId, schoolId, id);
  const abs = path.join(process.env.UPLOAD_DIR ?? "uploads", rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, buf);
  return prisma.fileObject.create({
    data: { id, orgId, schoolId, path: rel, mime, sizeBytes: buf.length, sha256: crypto.createHash("sha256").update(buf).digest("hex"), createdBy: req.user!.id },
  });
}
