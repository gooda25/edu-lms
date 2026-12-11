import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { decryptField } from "../core/crypto";
import { prisma } from "../core/db";
import { authUser, HttpError, requirePermission } from "../core/middleware";
import { listOf, paging } from "../core/paging";
import { verifyRequest } from "../core/security";
import { applyInbox, HANDLED_TYPES, retryInbox } from "../services/integration/apply";

const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const EVENTS_PATH = "/api/integration/v1/events";

// ---------- استقبال الأحداث من SMS (بتوقيع، من غير جلسة مستخدم) ----------
// أي توقيع أو ربط غلط = نفس الرد 401 عشان مانكشفش الروابط الموجودة
export const integrationRouter = Router();
const unauthorized = () => new HttpError(401, "invalid_signature", "توقيع أو ربط غير صالح", "Invalid signature or link");

const envelope = z.object({
  id: z.string().min(8).max(100), type: z.string().min(3).max(60), version: z.literal(1),
  occurredAt: z.string().refine((v) => !Number.isNaN(Date.parse(v))), source: z.literal("sms"),
  organizationId: z.string().min(1), schoolId: z.string().nullable().optional(), data: z.record(z.unknown()),
});

integrationRouter.post("/events", wrap(async (req, res) => {
  const linkHeader = String(req.get("x-edu-link") ?? ""), ts = String(req.get("x-edu-timestamp") ?? ""), sig = String(req.get("x-edu-signature") ?? "");
  const link = linkHeader ? await prisma.productLink.findFirst({ where: { externalLinkId: linkHeader, product: "sms" } }) : null;
  if (!link || link.status !== "active" || !link.signingKeyEnc) throw unauthorized();
  const raw: string | undefined = req.rawBody;
  if (!raw || !verifyRequest(decryptField(link.signingKeyEnc), { timestamp: ts, method: "POST", path: EVENTS_PATH, rawBody: raw, signature: sig })) throw unauthorized();
  const ev = envelope.parse(req.body);
  if (ev.organizationId !== link.externalOrganizationId) throw unauthorized();
  const idem = req.get("idempotency-key");
  if (idem && idem !== ev.id) throw new HttpError(400, "idempotency_mismatch", "مفتاح التكرار لا يطابق رقم الحدث", "Idempotency key does not match the event id");
  // نوع مش ليه معنى في LMS (مالية وغيرها): قبول من غير تخزين، بنفس رد مكتباتي
  if (!HANDLED_TYPES.has(ev.type)) return res.status(202).json({ ok: true, ignored: true });
  let row;
  try {
    row = await prisma.integrationInbox.create({ data: { orgId: link.organizationId, linkId: link.id, eventId: ev.id, type: ev.type, occurredAt: new Date(ev.occurredAt), payload: ev as unknown as Prisma.InputJsonValue } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return res.status(200).json({ ok: true, replay: true });
    throw e;
  }
  // وضع المعالج: بنخزّن بس ومنطبّقش لحد ما المدير يؤكد
  if (link.mode === "staging") return res.status(201).json({ ok: true, replay: false, staged: true });
  const out = await applyInbox(link, row);
  if (out === "applied") await retryInbox(link.organizationId, 200); // حدث وصل ممكن يفك أحداث معلّقة قبله
  res.status(201).json({ ok: true, replay: false });
}));

// ---------- شاشة مدير المؤسسة: الحالة والفشل والمعالج ----------
export const integrationAdminRouter = Router();
integrationAdminRouter.use(authUser, requirePermission("org.manage"));

async function smsLink(req: any) {
  const link = await prisma.productLink.findFirst({ where: { organizationId: req.user.orgId, product: "sms" } });
  if (!link) throw new HttpError(404, "no_link", "المؤسسة غير مربوطة بـSMS", "Organization is not linked to SMS");
  return link;
}
const counts = async (model: "integrationInbox" | "integrationOutbox", orgId: string) => {
  const rows = await (prisma[model] as any).groupBy({ by: ["status"], where: { orgId }, _count: { _all: true } });
  return Object.fromEntries(rows.map((r: any) => [r.status, r._count._all]));
};

integrationAdminRouter.get("/status", wrap(async (req, res) => {
  const link = await prisma.productLink.findFirst({ where: { organizationId: req.user.orgId, product: "sms" } });
  if (!link) return res.json({ linked: false });
  const last = await prisma.integrationInbox.findFirst({ where: { orgId: req.user.orgId }, orderBy: { receivedAt: "desc" }, select: { receivedAt: true } });
  res.json({ linked: true, status: link.status, mode: link.mode, inbox: await counts("integrationInbox", req.user.orgId), outbox: await counts("integrationOutbox", req.user.orgId), lastEventAt: last?.receivedAt ?? null });
}));

integrationAdminRouter.get("/inbox", wrap(async (req, res) => {
  const { take, skip } = paging(req, 50);
  const status = z.enum(["received", "applied", "pending", "failed"]).optional().parse(req.query.status);
  const where = { orgId: req.user.orgId, ...(status ? { status } : {}) };
  const [items, total] = await Promise.all([prisma.integrationInbox.findMany({ where, orderBy: { receivedAt: "desc" }, take, skip, select: { id: true, eventId: true, type: true, status: true, attempts: true, lastError: true, receivedAt: true } }), prisma.integrationInbox.count({ where })]);
  res.json(listOf(items, total));
}));
integrationAdminRouter.post("/inbox/retry", wrap(async (req, res) => {
  const n = await retryInbox(req.user.orgId, 500, false);
  res.json({ ok: true, result: { applied: n } });
}));

integrationAdminRouter.get("/outbox", wrap(async (req, res) => {
  const { take, skip } = paging(req, 50);
  const status = z.enum(["pending", "sending", "sent", "dead"]).optional().parse(req.query.status);
  const where = { orgId: req.user.orgId, ...(status ? { status } : {}) };
  const [items, total] = await Promise.all([prisma.integrationOutbox.findMany({ where, orderBy: { createdAt: "desc" }, take, skip, select: { id: true, eventId: true, type: true, status: true, attempts: true, lastError: true, createdAt: true, sentAt: true } }), prisma.integrationOutbox.count({ where })]);
  res.json(listOf(items, total));
}));
integrationAdminRouter.post("/outbox/:id/retry", wrap(async (req, res) => {
  const r = await prisma.integrationOutbox.updateMany({ where: { id: req.params.id, orgId: req.user.orgId, status: "dead" }, data: { status: "pending", nextAttemptAt: new Date(), attempts: 0, lastError: null } });
  if (!r.count) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  await audit(req, { action: "integration.outbox_retried", targetType: "IntegrationOutbox", targetId: req.params.id });
  res.json({ ok: true });
}));

// الإيقاف الإداري الجاي من SMS: مين موقوف دلوقتي (بدون أي سبب مالي، السبب «إداري» بس)
integrationAdminRouter.get("/holds", wrap(async (req, res) => {
  const { take, skip } = paging(req, 50);
  const where = { orgId: req.user.orgId, status: "active" };
  const [rows, total] = await Promise.all([prisma.accessHold.findMany({ where, orderBy: { since: "desc" }, take, skip }), prisma.accessHold.count({ where })]);
  const names = new Map((await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.studentId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: req.user.orgId }, select: { honorAccessHolds: true } });
  res.json({ enabled: org.honorAccessHolds, ...listOf(rows.map((r) => ({ studentId: r.studentId, name: names.get(r.studentId) ?? "", since: r.since })), total) });
}));

// ---------- معالج الترحيل من محلي إلى SMS ----------
// الأحداث بتتخزّن في وضع staging. المعاينة بتطابق طلاب LMS الموجودين بكود الطالب (مرة واحدة)، والتأكيد
// بيربطهم بمعرّف SMS من غير ما يتغيّر المعرّف الداخلي (فالدرجات والتسليمات تفضل ماسكة بأصحابها)، وبعدها بتتطبّق الأحداث.
const stagedStudents = async (orgId: string, linkId: string) => {
  const rows = await prisma.integrationInbox.findMany({ where: { orgId, linkId, status: "received", type: { startsWith: "student." } }, orderBy: { occurredAt: "asc" }, select: { payload: true } });
  const by = new Map<string, { studentId: string; code: string; fullName: string }>();
  for (const r of rows) { const d = (r.payload as any).data ?? {}; const id = String(d.studentId ?? ""); if (!id) continue; const cur = by.get(id); by.set(id, { studentId: id, code: String(d.code ?? cur?.code ?? ""), fullName: String(d.fullName ?? cur?.fullName ?? "") }); }
  return [...by.values()];
};
const norm = (s: string) => s.trim().toLowerCase();

async function plan(orgId: string, linkId: string) {
  const sms = await stagedStudents(orgId, linkId);
  const locals = await prisma.studentProfile.findMany({ where: { orgId, user: { source: "local" } }, select: { userId: true, studentNo: true, user: { select: { name: true } } } });
  const byCode = new Map<string, typeof locals>();
  for (const l of locals) byCode.set(norm(l.studentNo), [...(byCode.get(norm(l.studentNo)) ?? []), l]);
  const matched: { studentId: string; code: string; smsName: string; userId: string; localName: string }[] = [], unmatched: typeof sms = [], conflicts: { code: string; reason: string }[] = [];
  const seenCodes = new Map<string, number>();
  for (const s of sms) seenCodes.set(norm(s.code), (seenCodes.get(norm(s.code)) ?? 0) + 1);
  for (const s of sms) {
    const hit = s.code ? byCode.get(norm(s.code)) : undefined;
    if (!hit) unmatched.push(s);
    else if (hit.length > 1 || (seenCodes.get(norm(s.code)) ?? 0) > 1) conflicts.push({ code: s.code, reason: "duplicate_code" });
    else matched.push({ studentId: s.studentId, code: s.code, smsName: s.fullName, userId: hit[0]!.userId, localName: hit[0]!.user.name });
  }
  const matchedIds = new Set(matched.map((m) => m.userId));
  const localOnly = locals.filter((l) => !matchedIds.has(l.userId)).map((l) => ({ userId: l.userId, code: l.studentNo, name: l.user.name }));
  return { matched, unmatched, localOnly, conflicts };
}

integrationAdminRouter.get("/migration/preview", wrap(async (req, res) => {
  const link = await smsLink(req);
  const p = await plan(req.user.orgId, link.id);
  res.json({ mode: link.mode, matched: p.matched.length, unmatched: p.unmatched.length, localOnly: p.localOnly.length, conflicts: p.conflicts, samples: { matched: p.matched.slice(0, 20), unmatched: p.unmatched.slice(0, 20), localOnly: p.localOnly.slice(0, 20) } });
}));

integrationAdminRouter.post("/migration/commit", wrap(async (req, res) => {
  const link = await smsLink(req);
  if (link.mode !== "staging") throw new HttpError(409, "not_staging", "الربط ليس في وضع المراجعة", "Link is not in staging mode");
  const p = await plan(req.user.orgId, link.id);
  if (p.conflicts.length) throw new HttpError(409, "migration_conflicts", "يوجد أكواد مكررة تمنع الترحيل", "Duplicate codes block the migration");
  const mig = await prisma.$transaction(async (tx) => {
    for (const m of p.matched) await tx.user.update({ where: { id: m.userId }, data: { source: "sms", externalId: m.studentId } });
    await tx.productLink.update({ where: { id: link.id }, data: { mode: "live" } });
    return tx.integrationMigration.create({ data: { orgId: req.user.orgId, linkId: link.id, createdBy: req.user.id, matched: p.matched.map((m) => ({ userId: m.userId, externalId: m.studentId, previousSource: "local" })) } });
  });
  // تطبيق الأحداث المخزّنة بترتيب الوصول، وبعدين المعلّق منها
  const rows = await prisma.integrationInbox.findMany({ where: { orgId: req.user.orgId, linkId: link.id, status: "received" }, orderBy: { receivedAt: "asc" } });
  const live = { ...link, mode: "live" };
  for (const r of rows) await applyInbox(live, r);
  for (let i = 0; i < 5; i++) if (!(await retryInbox(req.user.orgId, 500))) break;
  await audit(req, { action: "integration.migration_committed", targetType: "ProductLink", targetId: link.id, meta: { matched: p.matched.length, events: rows.length } });
  res.json({ ok: true, result: { migrationId: mig.id, matched: p.matched.length, events: rows.length } });
}));

// تراجع: بيرجّع اللي اتربط لمحلي وبيوقف الربط. الأشخاص اللي اتنشأوا من SMS نفسه (مش اتطابقوا) بيفضلوا ومعلّمين source=sms.
integrationAdminRouter.post("/migration/revert", wrap(async (req, res) => {
  const link = await smsLink(req);
  const mig = await prisma.integrationMigration.findFirst({ where: { orgId: req.user.orgId, linkId: link.id, status: "committed" }, orderBy: { createdAt: "desc" } });
  if (!mig) throw new HttpError(404, "no_migration", "لا يوجد ترحيل للتراجع عنه", "No migration to revert");
  const items = mig.matched as { userId: string; previousSource: string }[];
  await prisma.$transaction([
    prisma.user.updateMany({ where: { orgId: req.user.orgId, id: { in: items.map((i) => i.userId) } }, data: { source: "local", externalId: null } }),
    prisma.productLink.update({ where: { id: link.id }, data: { status: "paused", mode: "staging" } }),
    prisma.integrationMigration.update({ where: { id: mig.id }, data: { status: "reverted", revertedAt: new Date() } }),
  ]);
  await audit(req, { action: "integration.migration_reverted", targetType: "ProductLink", targetId: link.id, meta: { restored: items.length } });
  res.json({ ok: true, result: { restored: items.length } });
}));
