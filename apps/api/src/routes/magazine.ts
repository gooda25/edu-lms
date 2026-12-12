// مجلة المدرسة (نفس نسق مجلة مكتباتي): أخبار وفعاليات ونتائج مسابقات وتكريمات بصور وفيديو.
// يكتب المسؤول الأعلى ومن يعيّنهم (إداريين ومعلمين، مش طلاب). كل مستخدمي المدرسة بيقروا المنشور، وصفحة عامة اختيارية.
import fsp from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError, resolveSchoolId, scopeSchoolIds } from "../core/middleware";
import { root } from "../core/uploads";
import { cfg } from "../core/settingsRegistry";
import { canEditMagazine, isSuper } from "../services/schoolRoles";
import { publicFileUrl } from "./files";

export const magazineRouter = Router();
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const nf = () => new HttpError(404, "not_found", "غير موجود", "Not found");
const bad = (code: string, ar: string, en: string, status = 400) => new HttpError(status, code, ar, en);

export const MAGAZINE_KINDS = ["news", "event", "competition", "honor", "other"] as const;
const SCHEMA_MAX_MEDIA = 50; // السقف الفعلي من الإعدادات (magazine.maxPostMedia) وبيتفحص في المسار
const PAGE = 12;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const isHttpUrl = (u: string) => { try { const x = new URL(u); return x.protocol === "http:" || x.protocol === "https:"; } catch { return false; } };

/** مواضيع: متنضّفة وبدون تكرار، 8 كحد أقصى وكل واحد 30 حرف */
export const cleanTags = (raw: unknown): string[] => {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,،\n]/) : [];
  const seen = new Set<string>();
  for (const x of list) {
    const tag = String(x).trim().replace(/^#+/, "").trim().slice(0, 30);
    if (tag) seen.add(tag);
    if (seen.size >= 8) break;
  }
  return [...seen];
};

/** فلاتر القارئ: بحث ونوع وموضوع وكاتب وشهر ("2026-11")، كلها اختيارية */
export const readerFilters = (query: Record<string, unknown>) => {
  const and: any[] = [];
  const q = String(query.q ?? "").trim().slice(0, 80);
  if (q) and.push({ OR: [{ title: { contains: q, mode: "insensitive" } }, { body: { contains: q, mode: "insensitive" } }, { byline: { contains: q, mode: "insensitive" } }, { customKind: { contains: q, mode: "insensitive" } }] });
  const kind = String(query.kind ?? "");
  if ((MAGAZINE_KINDS as readonly string[]).includes(kind)) and.push({ kind });
  const tag = String(query.tag ?? "").trim();
  if (tag) and.push({ tags: { has: tag } });
  const author = String(query.author ?? "").trim();
  if (author) and.push({ byline: author });
  const m = /^(\d{4})-(\d{2})$/.exec(String(query.month ?? ""));
  if (m) and.push({ publishedAt: { gte: new Date(Date.UTC(+m[1]!, +m[2]! - 1, 1)), lt: new Date(Date.UTC(+m[1]!, +m[2]!, 1)) } });
  return and;
};

async function facets(where: any) {
  const rows = await prisma.magazinePost.findMany({ where, take: 2000, orderBy: { publishedAt: "desc" }, select: { kind: true, tags: true, byline: true, publishedAt: true } });
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  const kinds = new Map<string, number>(), tags = new Map<string, number>(), authors = new Map<string, number>(), months = new Map<string, number>();
  for (const r of rows) { bump(kinds, r.kind); for (const t of r.tags) bump(tags, t); if (r.byline) bump(authors, r.byline); if (r.publishedAt) bump(months, r.publishedAt.toISOString().slice(0, 7)); }
  const top = (m: Map<string, number>, key: string, n: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, count]) => ({ [key]: k, count }));
  return { kinds: top(kinds, "kind", 10), tags: top(tags, "tag", 30), authors: top(authors, "author", 30), months: [...months.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 24).map(([month, count]) => ({ month, count })) };
}

// ─── الصفحة العامة (من غير دخول): نفس الـ404 لمؤسسة أو مدرسة غلط أو صفحة مقفولة ───
async function openPublicSchool(req: any) {
  const school = await prisma.school.findFirst({ where: { id: String(req.params.schoolId), org: { code: String(req.params.orgCode) } }, select: { id: true, name: true, magazinePublic: true } });
  if (!school?.magazinePublic) throw nf();
  return school;
}
magazineRouter.get("/public/:orgCode/:schoolId", wrap(async (req, res) => {
  const school = await openPublicSchool(req);
  const page = Math.max(1, parseInt(String(req.query.page)) || 1);
  const where = { schoolId: school.id, status: "published", AND: readerFilters(req.query) };
  const [posts, total] = await Promise.all([
    // مفيش معرّفات داخلية ولا حساب الكاتب: byline هو الاسم اللي اختاره المحرر
    prisma.magazinePost.findMany({ where, orderBy: { publishedAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE, select: { id: true, title: true, body: true, kind: true, customKind: true, tags: true, byline: true, accent: true, emoji: true, mediaFileIds: true, linkUrl: true, publishedAt: true } }),
    prisma.magazinePost.count({ where }),
  ]);
  res.setHeader("x-robots-tag", "noindex");
  // نوع الملف (صورة أو فيديو) بيتحدد من الفحص وقت الرفع
  const mimes = new Map((await prisma.fileObject.findMany({ where: { id: { in: posts.flatMap((p) => p.mediaFileIds) } }, select: { id: true, mime: true } })).map((f) => [f.id, f.mime]));
  res.json({ school: { name: school.name }, posts: posts.map(({ mediaFileIds, ...p }) => ({ ...p, media: mediaFileIds.map((id) => ({ url: publicFileUrl(id), kind: mimes.get(id)?.startsWith("video/") ? "video" : "image" })) })), pagination: { page, total, totalPages: Math.ceil(total / PAGE) } });
}));
magazineRouter.get("/public/:orgCode/:schoolId/facets", wrap(async (req, res) => {
  const school = await openPublicSchool(req);
  res.json(await facets({ schoolId: school.id, status: "published" }));
}));

// ─── كل ما بعد كده بيحتاج دخول ───
magazineRouter.use(authUser);

async function requireEditor(req: any) { if (!(await canEditMagazine(req))) throw bad("not_magazine_editor", "النشر في المجلة للمسؤول الأعلى ومن يحدده فقط", "Only the admin and chosen editors can publish", 403); }

// إعدادات الصفحة العامة (المسؤول الأعلى)
magazineRouter.get("/settings", wrap(async (req, res) => {
  if (!isSuper(req)) throw bad("permission_denied", "لمسؤول المؤسسة الأعلى فقط", "Organization admin only", 403);
  const schoolId = await resolveSchoolId(req, req.query.schoolId as string | undefined);
  const s = await prisma.school.findUniqueOrThrow({ where: { id: schoolId }, select: { magazinePublic: true, org: { select: { code: true } } } });
  res.json({ enabled: s.magazinePublic, orgCode: s.org.code, schoolId });
}));
magazineRouter.put("/settings", wrap(async (req, res) => {
  if (!isSuper(req)) throw bad("permission_denied", "لمسؤول المؤسسة الأعلى فقط", "Organization admin only", 403);
  const schoolId = await resolveSchoolId(req, req.query.schoolId as string | undefined);
  const b = z.object({ enabled: z.boolean() }).parse(req.body);
  await prisma.school.update({ where: { id: schoolId }, data: { magazinePublic: b.enabled } });
  await audit(req, { action: "magazine.public_changed", schoolId, targetType: "School", targetId: schoolId, meta: { enabled: b.enabled } });
  res.json({ enabled: b.enabled });
}));

// المحررون (المسؤول الأعلى): الحاليين أولًا وبعدهم باقي الإداريين والمعلمين (قابلة للبحث، 100 كحد أقصى)
magazineRouter.get("/editors", wrap(async (req, res) => {
  if (!isSuper(req)) throw bad("permission_denied", "لمسؤول المؤسسة الأعلى فقط", "Organization admin only", 403);
  const search = String(req.query.search ?? "").trim().slice(0, 60);
  const users = await prisma.user.findMany({ where: { orgId: req.user.orgId, schoolId: { in: await scopeSchoolIds(req) }, kind: { in: ["staff", "teacher"] }, status: "active", erasedAt: null, ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" } }, { email: { contains: search, mode: "insensitive" } }] } : {}) }, select: { id: true, name: true, email: true, kind: true, magazineEditor: true }, orderBy: [{ magazineEditor: "desc" }, { name: "asc" }], take: 100 });
  res.json({ items: users });
}));
magazineRouter.put("/editors/:userId", wrap(async (req, res) => {
  if (!isSuper(req)) throw bad("permission_denied", "لمسؤول المؤسسة الأعلى فقط", "Organization admin only", 403);
  const b = z.object({ editor: z.boolean() }).parse(req.body);
  const target = await prisma.user.findFirst({ where: { id: req.params.userId, orgId: req.user.orgId, kind: { in: ["staff", "teacher"] }, schoolId: { in: await scopeSchoolIds(req) } }, select: { id: true } });
  if (!target) throw nf();
  await prisma.user.update({ where: { id: target.id }, data: { magazineEditor: b.editor } });
  await audit(req, { action: "magazine.editor_changed", targetType: "User", targetId: target.id, meta: { editor: b.editor } });
  res.json({ ok: true });
}));

const postSchema = z.object({
  title: z.string().trim().min(2).max(200),
  body: z.string().max(20000).default(""),
  kind: z.enum(MAGAZINE_KINDS).default("news"),
  linkUrl: z.string().trim().max(500).nullable().optional(),
  status: z.enum(["draft", "published"]).default("draft"),
  schoolId: z.string().nullable().optional(),
  customKind: z.string().trim().max(40).nullable().optional(),
  tags: z.union([z.array(z.string()), z.string()]).optional(),
  byline: z.string().trim().max(80).nullable().optional(),
  accent: z.string().regex(HEX_COLOR).nullable().optional(),
  emoji: z.string().trim().max(8).nullable().optional(),
  mediaFileIds: z.array(z.string()).max(SCHEMA_MAX_MEDIA).optional(),
});
type PostIn = z.infer<typeof postSchema> | Partial<z.infer<typeof postSchema>>;
const extra = (b: PostIn) => ({
  ...(b.kind !== undefined || b.customKind !== undefined ? { customKind: b.kind === "other" || (b.kind === undefined && b.customKind) ? b.customKind || null : null } : {}),
  ...(b.tags !== undefined && { tags: cleanTags(b.tags) }),
  ...(b.byline !== undefined && { byline: b.byline || null }),
  ...(b.accent !== undefined && { accent: b.accent || null }),
  ...(b.emoji !== undefined && { emoji: b.emoji || null }),
});
async function checkMedia(req: any, schoolId: string, ids: string[]) {
  const uniq = [...new Set(ids)];
  if (uniq.length > (await cfg("magazine.maxPostMedia"))) throw bad("too_many_files", "عدد الملفات أكبر من المسموح للخبر الواحد", "Too many files for one post");
  if ((await prisma.fileObject.count({ where: { id: { in: uniq }, orgId: req.user.orgId, schoolId, purpose: "magazine" } })) !== uniq.length) throw bad("file_not_found", "ملف غير موجود", "File not found");
  return uniq;
}
async function removeFiles(ids: string[]) {
  for (const f of await prisma.fileObject.findMany({ where: { id: { in: ids } } })) {
    try { await fsp.rm(path.join(root(), f.path), { force: true }); } catch { /* ملف زيادة مش مشكلة */ }
    await prisma.fileObject.delete({ where: { id: f.id } });
  }
}

// القايمة: المحرر بيشوف المسودات كمان، والباقي بيشوفوا المنشور بس
magazineRouter.get("/", wrap(async (req, res) => {
  const canEdit = await canEditMagazine(req);
  const page = Math.max(1, parseInt(String(req.query.page)) || 1);
  const st = String(req.query.status);
  const statusFilter = canEdit && ["draft", "published"].includes(st) ? { status: st } : canEdit ? {} : { status: "published" };
  const where = { orgId: req.user.orgId, schoolId: { in: await scopeSchoolIds(req) }, ...statusFilter, AND: readerFilters(req.query) };
  const [posts, total] = await Promise.all([
    prisma.magazinePost.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
    prisma.magazinePost.count({ where }),
  ]);
  res.json({ items: posts, canEdit, canManageEditors: isSuper(req), pagination: { page, total, totalPages: Math.ceil(total / PAGE) } });
}));
magazineRouter.get("/facets", wrap(async (req, res) => {
  const canEdit = await canEditMagazine(req);
  res.json(await facets({ orgId: req.user.orgId, schoolId: { in: await scopeSchoolIds(req) }, ...(canEdit ? {} : { status: "published" }) }));
}));

magazineRouter.post("/", wrap(async (req, res) => {
  await requireEditor(req);
  const b = postSchema.parse(req.body);
  if (b.linkUrl && !isHttpUrl(b.linkUrl)) throw bad("invalid_link", "الرابط يجب أن يبدأ بـ http:// أو https://", "The link must start with http:// or https://");
  let schoolId: string;
  try { schoolId = await resolveSchoolId(req, b.schoolId ?? undefined); } catch { throw bad("branch_required", "اختر فرعًا محددًا قبل النشر", "Select a specific branch before publishing"); }
  const media = b.mediaFileIds ? await checkMedia(req, schoolId, b.mediaFileIds) : [];
  const author = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id }, select: { name: true } });
  const post = await prisma.magazinePost.create({ data: { orgId: req.user.orgId, schoolId, title: b.title, body: b.body, kind: b.kind, linkUrl: b.linkUrl || null, status: b.status, publishedAt: b.status === "published" ? new Date() : null, mediaFileIds: media, createdById: req.user.id, createdByName: author.name, ...extra(b), byline: b.byline || author.name } });
  await audit(req, { action: "magazine.post_created", schoolId, targetType: "MagazinePost", targetId: post.id });
  res.status(201).json(post);
}));

async function findPost(req: any) {
  const p = await prisma.magazinePost.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!p || !(await scopeSchoolIds(req)).includes(p.schoolId)) throw nf();
  return p;
}
magazineRouter.put("/:id", wrap(async (req, res) => {
  await requireEditor(req);
  const post = await findPost(req);
  const b = postSchema.partial().parse(req.body);
  if (b.linkUrl && !isHttpUrl(b.linkUrl)) throw bad("invalid_link", "الرابط يجب أن يبدأ بـ http:// أو https://", "The link must start with http:// or https://");
  let media: string[] | undefined;
  if (b.mediaFileIds) { media = await checkMedia(req, post.schoolId, b.mediaFileIds); await removeFiles(post.mediaFileIds.filter((f) => !media!.includes(f))); }
  const updated = await prisma.magazinePost.update({ where: { id: post.id }, data: {
    ...(b.title !== undefined && { title: b.title }), ...(b.body !== undefined && { body: b.body }), ...(b.kind !== undefined && { kind: b.kind }),
    ...(b.linkUrl !== undefined && { linkUrl: b.linkUrl || null }), ...(b.status !== undefined && { status: b.status }), ...(media && { mediaFileIds: media }), ...extra(b),
    // تاريخ أول نشر بيفضل ثابت لو اتعدّل بعدين
    ...(b.status === "published" && !post.publishedAt && { publishedAt: new Date() }),
  } });
  res.json(updated);
}));
magazineRouter.delete("/:id", wrap(async (req, res) => {
  await requireEditor(req);
  const post = await findPost(req);
  await removeFiles(post.mediaFileIds);
  await prisma.magazinePost.delete({ where: { id: post.id } });
  await audit(req, { action: "magazine.post_deleted", schoolId: post.schoolId, targetType: "MagazinePost", targetId: post.id });
  res.json({ ok: true });
}));
