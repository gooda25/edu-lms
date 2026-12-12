// المفقودات (نفس نسق مكتباتي): أغراض لقتها المدرسة بتتعرض لطلابها عشان صاحبها يتعرف عليها ويستلمها.
// الكتابة للمسؤول الأعلى ومدير الفرع ومن يعيّنه المسؤول. القراءة لأي مستخدم جوه المدرسة. رابط عام اختياري
// بتوكن عشوائي (بيتغيّر لو اتسرّب) بيرجّع أقل بيانات ممكنة: عنوان ووصف وصور وتاريخ من غير أي اسم أو معرّف داخلي.
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError, resolveSchoolId, scopeSchoolIds } from "../core/middleware";
import { root } from "../core/uploads";
import { cfg } from "../core/settingsRegistry";
import { canManageLostFound, isSuper } from "../services/schoolRoles";
import { publicFileUrl } from "./files";

export const lostFoundRouter = Router();
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const nf = () => new HttpError(404, "not_found", "غير موجود", "Not found");
const bad = (code: string, ar: string, en: string, status = 400) => new HttpError(status, code, ar, en);
const SCHEMA_MAX_PHOTOS = 20; // السقف الفعلي من الإعدادات (lostFound.maxPhotos) وبيتفحص في المسار
const PAGE = 24;
export const MIN_NAME_WORDS = 4; // اسم الطالب رباعي

// حماية بسيطة للطلبات العامة: 5 طلبات كل 15 دقيقة لكل IP (في الذاكرة)
const hits = new Map<string, number[]>();
const publicLimiter = async (req: any, _res: any, next: any) => {
  try {
    const max = await cfg("lostFound.publicClaimsPer15Min");
    const k = `${req.ip}`, now = Date.now(), list = (hits.get(k) ?? []).filter((t) => now - t < 15 * 60_000);
    if (list.length >= max) return next(bad("too_many_attempts", "محاولات كثيرة، حاول لاحقًا", "Too many attempts, try later", 429));
    list.push(now); hits.set(k, list); next();
  } catch (e) { next(e); }
};
export const _resetLostFoundLimiter = () => hits.clear();

const parseDate = (v?: string | null) => { if (!v) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; };
const itemSchema = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).default(""),
  foundPlace: z.string().trim().max(120).nullable().optional(),
  foundDate: z.string().nullable().optional(),
  photoFileIds: z.array(z.string()).max(SCHEMA_MAX_PHOTOS).optional(),
  status: z.enum(["found", "returned"]).optional(),
  returnedToName: z.string().trim().max(120).nullable().optional(),
  returnedToContact: z.string().trim().max(40).nullable().optional(),
  schoolId: z.string().nullable().optional(),
});

async function requireManager(req: any) { if (!(await canManageLostFound(req))) throw bad("permission_denied", "ليس لديك صلاحية", "Permission denied", 403); }
function requireSuper(req: any) { if (!isSuper(req)) throw bad("permission_denied", "لمسؤول المؤسسة الأعلى فقط", "Organization admin only", 403); }

// الصور لازم تكون ملفات المفقودات لنفس المدرسة (اتفحص محتواها عند الرفع)
async function checkPhotos(req: any, schoolId: string, ids: string[]) {
  const uniq = [...new Set(ids)];
  if (uniq.length > (await cfg("lostFound.maxPhotos"))) throw bad("too_many_photos", "عدد الصور أكبر من المسموح", "Too many photos");
  const n = await prisma.fileObject.count({ where: { id: { in: uniq }, orgId: req.user.orgId, schoolId, purpose: "lostfound" } });
  if (n !== uniq.length) throw bad("file_not_found", "ملف غير موجود", "File not found");
  return uniq;
}
async function removeFiles(ids: string[]) {
  for (const f of await prisma.fileObject.findMany({ where: { id: { in: ids } } })) {
    try { await fsp.rm(path.join(root(), f.path), { force: true }); } catch { /* ملف زيادة مش مشكلة */ }
    await prisma.fileObject.delete({ where: { id: f.id } });
  }
}

async function grades(schoolId: string) {
  return [...new Set((await prisma.unit.findMany({ where: { schoolId, kind: { in: ["grade", "level"] } }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { name: true } })).map((u) => u.name))];
}
async function sections(orgId: string) {
  return (await prisma.school.findMany({ where: { orgId }, orderBy: { name: "asc" }, select: { name: true } })).map((s) => s.name);
}

// ─── عام (من غير دخول): نفس الـ404 لتوكن غلط أو رابط مقفول ───
lostFoundRouter.get("/public/:token", wrap(async (req, res) => {
  const token = String(req.params.token);
  if (!/^[a-f0-9]{32}$/.test(token)) throw nf();
  const school = await prisma.school.findUnique({ where: { lostFoundToken: token }, select: { id: true, orgId: true, name: true, lostFoundPublic: true } });
  if (!school?.lostFoundPublic) throw nf();
  const page = Math.max(1, parseInt(String(req.query.page)) || 1);
  const q = String(req.query.q ?? "").trim().slice(0, 80);
  const like = { contains: q, mode: "insensitive" as const };
  const where = { schoolId: school.id, status: "found", ...(q ? { OR: [{ title: like }, { description: like }, { foundPlace: like }] } : {}) };
  const [items, total] = await Promise.all([
    prisma.lostFoundItem.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE, select: { id: true, title: true, description: true, foundPlace: true, foundDate: true, photoFileIds: true, createdAt: true } }),
    prisma.lostFoundItem.count({ where }),
  ]);
  res.setHeader("x-robots-tag", "noindex, nofollow");
  res.json({ school: { name: school.name }, items: items.map(({ photoFileIds, ...i }) => ({ ...i, photos: photoFileIds.map(publicFileUrl) })), sections: await sections(school.orgId), grades: await grades(school.id), pagination: { page, total, totalPages: Math.ceil(total / PAGE) } });
}));

const claimSchema = z.object({
  message: z.string().trim().max(500).default(""),
  studentName: z.string().trim().max(120).default(""),
  guardianName: z.string().trim().max(80).default(""),
  contact: z.string().trim().max(40).default(""),
  section: z.string().trim().max(80).default(""),
  grade: z.string().trim().max(40).default(""),
  classroom: z.string().trim().max(30).default(""),
  lostAt: z.string().trim().max(80).default(""),
  website: z.string().optional(), // حقل مخفي للبوتات
});
function claimProblem(b: z.infer<typeof claimSchema>, isPublic: boolean) {
  const e = (ar: string, en: string) => bad("claim_incomplete", ar, en);
  if (b.studentName.split(/\s+/).filter(Boolean).length < MIN_NAME_WORDS) return e("اكتب اسم الطالب رباعيًا", "Write the student's full four-part name");
  if (!b.section) return e("اكتب القسم أو الكلية", "Write the section or college");
  if (!b.grade) return e("اكتب الصف الدراسي", "Write the grade");
  if (!b.classroom) return e("اكتب رقم الفصل", "Write the class number");
  if (!b.lostAt) return e("اكتب وقت فقد الغرض", "Write when it was lost");
  if (isPublic) {
    if (b.guardianName.length < 2) return e("اكتب اسم ولي الأمر", "Write the guardian's name");
    if (b.contact.length < 5) return e("اكتب رقم هاتف للتواصل", "Write a phone number");
  }
  return null;
}
const claimFields = (b: z.infer<typeof claimSchema>) => ({ contactName: b.studentName, guardianName: b.guardianName || null, contact: b.contact || null, section: b.section || null, grade: b.grade || null, classroom: b.classroom || null, lostAt: b.lostAt || null, message: b.message });

lostFoundRouter.post("/public/:token/claim/:itemId", publicLimiter, wrap(async (req, res) => {
  const token = String(req.params.token);
  if (!/^[a-f0-9]{32}$/.test(token)) throw nf();
  const b = claimSchema.parse(req.body ?? {});
  if (b.website) return res.json({ ok: true }); // بوت: نرد نجاح من غير حفظ
  const p = claimProblem(b, true); if (p) throw p;
  const school = await prisma.school.findUnique({ where: { lostFoundToken: token }, select: { id: true, orgId: true, lostFoundPublic: true } });
  if (!school?.lostFoundPublic) throw nf();
  const item = await prisma.lostFoundItem.findFirst({ where: { id: String(req.params.itemId), schoolId: school.id, status: "found" }, select: { id: true } });
  if (!item) throw nf();
  if ((await prisma.lostFoundClaim.count({ where: { itemId: item.id, status: "new" } })) >= (await cfg("lostFound.maxOpenClaimsPerItem"))) throw bad("too_many_claims", "وصلت طلبات كثيرة لهذا الغرض، تواصل مع المدرسة", "Too many requests for this item, contact the school", 429);
  await prisma.lostFoundClaim.create({ data: { orgId: school.orgId, schoolId: school.id, itemId: item.id, ...claimFields(b), source: "public" } });
  res.status(201).json({ ok: true });
}));

// ─── كل ما بعد كده بيحتاج دخول ───
lostFoundRouter.use(authUser);

async function schoolOf(req: any, requested?: string | null) {
  try { return await resolveSchoolId(req, requested ?? (req.query.schoolId as string | undefined)); }
  catch { throw bad("branch_required", "اختر الفرع أولًا", "Choose a branch first", 400); }
}
async function findItem(req: any) {
  const item = await prisma.lostFoundItem.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!item || !(await scopeSchoolIds(req)).includes(item.schoolId)) throw nf();
  return item;
}

// إعدادات الرابط العام (المسؤول الأعلى): القفل بيمنع الرابط فورًا، والتجديد بيبطّل القديم
async function settingsOf(schoolId: string) {
  const s = await prisma.school.findUnique({ where: { id: schoolId }, select: { lostFoundPublic: true, lostFoundToken: true } });
  return { enabled: !!s?.lostFoundPublic, token: s?.lostFoundPublic ? s.lostFoundToken : null };
}
lostFoundRouter.get("/settings", wrap(async (req, res) => { requireSuper(req); res.json(await settingsOf(await schoolOf(req))); }));
lostFoundRouter.put("/settings", wrap(async (req, res) => {
  requireSuper(req);
  const schoolId = await schoolOf(req);
  const b = z.object({ enabled: z.boolean().optional(), regenerate: z.boolean().optional() }).parse(req.body ?? {});
  const cur = await prisma.school.findUniqueOrThrow({ where: { id: schoolId }, select: { lostFoundToken: true } });
  const data: { lostFoundPublic?: boolean; lostFoundToken?: string } = {};
  if (typeof b.enabled === "boolean") data.lostFoundPublic = b.enabled;
  if (b.regenerate || (b.enabled === true && !cur.lostFoundToken)) data.lostFoundToken = crypto.randomBytes(16).toString("hex");
  if (Object.keys(data).length) { await prisma.school.update({ where: { id: schoolId }, data }); await audit(req, { action: "lost_found.public_link_changed", schoolId, targetType: "School", targetId: schoolId, meta: { enabled: b.enabled, regenerate: !!b.regenerate } }); }
  res.json(await settingsOf(schoolId));
}));

lostFoundRouter.get("/permissions", wrap(async (req, res) => {
  const manage = await canManageLostFound(req);
  res.json({ manage, claims: manage, settings: isSuper(req) });
}));

// قايمة الأغراض: الكل بيشوف المعروض، والمسؤول بيشوف المسلّم كمان (?status=returned|all)
lostFoundRouter.get("/", wrap(async (req, res) => {
  const manager = await canManageLostFound(req);
  const scope = await scopeSchoolIds(req);
  let schoolFilter: string[] = scope;
  if (req.query.schoolId) { if (!scope.includes(String(req.query.schoolId))) throw bad("forbidden", "غير مسموح", "Not allowed", 403); schoolFilter = [String(req.query.schoolId)]; }
  const st = String(req.query.status ?? "found");
  const where: any = { orgId: req.user.orgId, schoolId: { in: schoolFilter } };
  if (!manager || st === "found") where.status = "found"; else if (st === "returned") where.status = "returned";
  const and: any[] = [];
  const q = String(req.query.q ?? "").trim().slice(0, 80);
  if (q) { const like = { contains: q, mode: "insensitive" as const }; and.push({ OR: [{ title: like }, { description: like }, { foundPlace: like }, ...(manager ? [{ returnedToName: like }] : [])] }); }
  const place = String(req.query.place ?? "").trim().slice(0, 80);
  if (place) and.push({ foundPlace: { contains: place, mode: "insensitive" } });
  const from = parseDate(String(req.query.from ?? "")), to = parseDate(String(req.query.to ?? ""));
  if (from || to) and.push({ [where.status === "returned" ? "returnedAt" : "createdAt"]: { ...(from && { gte: from }), ...(to && { lt: new Date(to.getTime() + 864e5) }) } });
  if (and.length) where.AND = and;
  const page = Math.max(1, parseInt(String(req.query.page)) || 1);
  const [items, total] = await Promise.all([
    prisma.lostFoundItem.findMany({ where, orderBy: where.status === "returned" ? { returnedAt: "desc" } : { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
    prisma.lostFoundItem.count({ where }),
  ]);
  // اسم من رفع الغرض وبيانات المستلم مش للعرض العام
  const data = manager ? items : items.map(({ createdById, createdByName, returnedAt, returnedToName, returnedToContact, returnedByName, returnedClaimId, ...rest }) => rest);
  const one = schoolFilter.length === 1 ? schoolFilter[0]! : null;
  res.json({ items: data, pagination: { page, total, totalPages: Math.ceil(total / PAGE) }, ...(page === 1 && one ? { sections: await sections(req.user.orgId), grades: await grades(one) } : {}) });
}));

lostFoundRouter.post("/", wrap(async (req, res) => {
  await requireManager(req);
  const b = itemSchema.parse(req.body);
  const schoolId = await schoolOf(req, b.schoolId);
  const photos = b.photoFileIds ? await checkPhotos(req, schoolId, b.photoFileIds) : [];
  const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id }, select: { name: true } });
  const item = await prisma.lostFoundItem.create({ data: { orgId: req.user.orgId, schoolId, title: b.title, description: b.description, foundPlace: b.foundPlace || null, foundDate: parseDate(b.foundDate), photoFileIds: photos, createdById: req.user.id, createdByName: me.name } });
  await audit(req, { action: "lost_found.item_created", schoolId, targetType: "LostFoundItem", targetId: item.id });
  res.status(201).json(item);
}));

lostFoundRouter.put("/:id", wrap(async (req, res) => {
  await requireManager(req);
  const item = await findItem(req);
  const b = itemSchema.partial().parse(req.body);
  // تسليم يدوي من غير طلب: لازم اسم المستلم عشان يبقى فيه سجل
  if (b.status === "returned" && !(b.returnedToName && b.returnedToName.length >= 2)) throw bad("receiver_required", "اكتب اسم المستلم", "Write who received it");
  const me = b.status === "returned" ? (await prisma.user.findUniqueOrThrow({ where: { id: req.user.id }, select: { name: true } })).name : null;
  let photos: string[] | undefined;
  if (b.photoFileIds) {
    photos = await checkPhotos(req, item.schoolId, b.photoFileIds);
    await removeFiles(item.photoFileIds.filter((f) => !photos!.includes(f)));
  }
  const updated = await prisma.lostFoundItem.update({ where: { id: item.id }, data: {
    ...(b.title !== undefined && { title: b.title }), ...(b.description !== undefined && { description: b.description }),
    ...(b.foundPlace !== undefined && { foundPlace: b.foundPlace || null }), ...(b.foundDate !== undefined && { foundDate: parseDate(b.foundDate) }),
    ...(photos && { photoFileIds: photos }), ...(b.status !== undefined && { status: b.status }),
    ...(b.status === "returned" && { returnedAt: new Date(), returnedByName: me, returnedToName: b.returnedToName, returnedToContact: b.returnedToContact || null }),
    ...(b.status === "found" && { returnedAt: null, returnedByName: null, returnedToName: null, returnedToContact: null, returnedClaimId: null }),
  } });
  res.json(updated);
}));

lostFoundRouter.post("/:id/reopen", wrap(async (req, res) => {
  await requireManager(req);
  const item = await findItem(req);
  res.json(await prisma.lostFoundItem.update({ where: { id: item.id }, data: { status: "found", returnedAt: null, returnedToName: null, returnedToContact: null, returnedByName: null, returnedClaimId: null } }));
}));

lostFoundRouter.delete("/:id", wrap(async (req, res) => {
  await requireManager(req);
  const item = await findItem(req);
  await removeFiles(item.photoFileIds);
  await prisma.lostFoundItem.delete({ where: { id: item.id } });
  await audit(req, { action: "lost_found.item_deleted", schoolId: item.schoolId, targetType: "LostFoundItem", targetId: item.id });
  res.json({ ok: true });
}));

// طلب استلام من مستخدم داخل (طالب أو ولي أمر أو معلم)
lostFoundRouter.post("/:id/claim", wrap(async (req, res) => {
  const item = await findItem(req);
  if (item.status !== "found") throw nf();
  const b = claimSchema.parse(req.body ?? {});
  const p = claimProblem(b, false); if (p) throw p;
  if (await prisma.lostFoundClaim.findFirst({ where: { itemId: item.id, userId: req.user.id, status: "new" }, select: { id: true } })) throw bad("claim_exists", "أرسلت طلبًا لهذا الغرض من قبل", "You already sent a request for this item", 409);
  await prisma.lostFoundClaim.create({ data: { orgId: req.user.orgId, schoolId: item.schoolId, itemId: item.id, userId: req.user.id, ...claimFields(b), source: "student" } });
  res.status(201).json({ ok: true });
}));

// المعيّنون لمعالجة المفقودات (المسؤول الأعلى): المعلمون والإداريون غير المسؤولين الأعلى
lostFoundRouter.get("/handlers", wrap(async (req, res) => {
  requireSuper(req);
  const users = await prisma.user.findMany({ where: { orgId: req.user.orgId, kind: { in: ["staff", "teacher"] }, status: "active", erasedAt: null, OR: [{ schoolId: { in: await scopeSchoolIds(req) } }] }, select: { id: true, name: true, email: true, kind: true, lostFoundHandler: true }, orderBy: { name: "asc" }, take: 200 });
  res.json({ items: users });
}));
lostFoundRouter.put("/handlers/:userId", wrap(async (req, res) => {
  requireSuper(req);
  const b = z.object({ enabled: z.boolean() }).parse(req.body);
  const target = await prisma.user.findFirst({ where: { id: req.params.userId, orgId: req.user.orgId, kind: { in: ["staff", "teacher"] }, schoolId: { in: await scopeSchoolIds(req) } }, select: { id: true } });
  if (!target) throw nf();
  await prisma.user.update({ where: { id: target.id }, data: { lostFoundHandler: b.enabled } });
  await audit(req, { action: "lost_found.handler_changed", targetType: "User", targetId: target.id, meta: { enabled: b.enabled } });
  res.json({ ok: true, enabled: b.enabled });
}));

// طلبات الاستلام (للمسؤولين)
lostFoundRouter.get("/claims", wrap(async (req, res) => {
  await requireManager(req);
  const scope = await scopeSchoolIds(req);
  const st = String(req.query.status ?? "new");
  const where: any = { orgId: req.user.orgId, schoolId: { in: scope } };
  if (["new", "done", "rejected", "closed"].includes(st)) where.status = st;
  const q = String(req.query.q ?? "").trim().slice(0, 80);
  if (q) { const like = { contains: q, mode: "insensitive" as const }; where.OR = [{ contactName: like }, { guardianName: like }, { contact: like }, { section: like }, { grade: like }, { classroom: like }, { item: { title: like } }]; }
  const [claims, newCount] = await Promise.all([
    prisma.lostFoundClaim.findMany({ where, orderBy: { createdAt: "desc" }, take: 100, include: { item: { select: { title: true, photoFileIds: true, status: true } } } }),
    prisma.lostFoundClaim.count({ where: { orgId: req.user.orgId, schoolId: { in: scope }, status: "new" } }),
  ]);
  res.json({ items: claims, newCount });
}));

async function claimOf(req: any) {
  const c = await prisma.lostFoundClaim.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!c || !(await scopeSchoolIds(req)).includes(c.schoolId)) throw nf();
  return c;
}
const nameOf = async (req: any) => (await prisma.user.findUniqueOrThrow({ where: { id: req.user.id }, select: { name: true } })).name;

// تسليم الغرض لصاحب الطلب: الطلب «تم» والغرض «تم التسليم» ببيانات المستلم والوقت، وباقي الطلبات المفتوحة بتتقفل
lostFoundRouter.put("/claims/:id/deliver", wrap(async (req, res) => {
  await requireManager(req);
  const claim = await claimOf(req);
  const by = await nameOf(req), now = new Date();
  // المطالبة بالغرض ذرّية: طلبين تسليم متزامنين مايسلّموش نفس الغرض مرتين
  const taken = await prisma.lostFoundItem.updateMany({ where: { id: claim.itemId, status: "found" }, data: { status: "returned", returnedAt: now, returnedByName: by, returnedClaimId: claim.id, returnedToName: claim.guardianName ? `${claim.contactName} (ولي الأمر: ${claim.guardianName})` : claim.contactName, returnedToContact: claim.contact } });
  if (!taken.count) throw bad("already_returned", "هذا الغرض سُلّم من قبل", "This item was already handed over", 409);
  await prisma.lostFoundClaim.update({ where: { id: claim.id }, data: { status: "done", handledByName: by, handledAt: now } });
  await prisma.lostFoundClaim.updateMany({ where: { itemId: claim.itemId, status: "new", id: { not: claim.id } }, data: { status: "closed", handledByName: by, handledAt: now } });
  await audit(req, { action: "lost_found.item_delivered", schoolId: claim.schoolId, targetType: "LostFoundItem", targetId: claim.itemId, meta: { claimId: claim.id } });
  res.json(await prisma.lostFoundItem.findUniqueOrThrow({ where: { id: claim.itemId } }));
}));

// رفض الطلب (من غير تسليم) أو إعادته للمراجعة
lostFoundRouter.put("/claims/:id", wrap(async (req, res) => {
  await requireManager(req);
  const claim = await claimOf(req);
  const status = z.object({ status: z.enum(["rejected", "new"]) }).parse(req.body).status;
  res.json(await prisma.lostFoundClaim.update({ where: { id: claim.id }, data: { status, handledByName: status === "new" ? null : await nameOf(req), handledAt: status === "new" ? null : new Date() } }));
}));
