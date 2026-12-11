import { parseChannels } from "@lms/core";
import { cfg } from "../core/settingsRegistry";
import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError, requirePermission } from "../core/middleware";
import { listOf, paging } from "../core/paging";
import { getSetting } from "../core/settings";
import { resolveAudience } from "../services/notifications/audience";
import { nudge, notify, outcomeOf, retryDelivery } from "../services/notifications/engine";
import { EXTERNAL_CHANNELS } from "../services/notifications/providers";
import { MUTABLE_CATEGORIES } from "../services/notifications/templates";

const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);

// ---------- صندوق الوارد والتفضيلات للمستخدم نفسه (/api/me/...) ----------
export const myNotificationsRouter = Router();
myNotificationsRouter.use(authUser);

myNotificationsRouter.get("/notifications", wrap(async (req, res) => {
  const { take, skip } = paging(req);
  const where: any = { recipientId: req.user.id, deliveries: { some: { channel: "in_app" } } };
  if (req.query.unread === "1") where.readAt = null;
  const [items, total, unread] = await Promise.all([
    prisma.notification.findMany({ where, orderBy: { createdAt: "desc" }, take, skip, select: { id: true, type: true, category: true, title: true, body: true, data: true, createdAt: true, readAt: true } }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { recipientId: req.user.id, readAt: null, deliveries: { some: { channel: "in_app" } } } }),
  ]);
  res.json({ ...listOf(items, total), unread });
}));

async function markRead(userId: string, ids: string[] | null, now = new Date()) {
  const where: any = { recipientId: userId, readAt: null, ...(ids ? { id: { in: ids } } : {}) };
  const rows = await prisma.notification.findMany({ where, select: { id: true } });
  if (!rows.length) return 0;
  const nids = rows.map((r) => r.id);
  await prisma.$transaction(async (tx) => {
    await tx.notification.updateMany({ where: { id: { in: nids } }, data: { readAt: now } });
    const del = await tx.notificationDelivery.findMany({ where: { notificationId: { in: nids }, channel: "in_app" }, select: { id: true } });
    await tx.notificationDelivery.updateMany({ where: { id: { in: del.map((d) => d.id) } }, data: { status: "read", readAt: now } });
    await tx.notificationDeliveryEvent.createMany({ data: del.map((d) => ({ deliveryId: d.id, status: "read", at: now })) });
  });
  return rows.length;
}

myNotificationsRouter.post("/notifications/read-all", wrap(async (req, res) => res.json({ ok: true, result: { read: await markRead(req.user.id, null) } })));
myNotificationsRouter.post("/notifications/:id/read", wrap(async (req, res) => {
  const n = await prisma.notification.findFirst({ where: { id: req.params.id, recipientId: req.user.id } });
  if (!n) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  res.json({ ok: true, result: { read: await markRead(req.user.id, [n.id]) } });
}));

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
myNotificationsRouter.get("/notification-preferences", wrap(async (req, res) => {
  const p = await prisma.notificationPreference.findUnique({ where: { recipientType_recipientId: { recipientType: "user", recipientId: req.user.id } } });
  const defaults = parseChannels(await cfg("notifications.defaultChannels"));
  res.json({ channels: p?.channels ?? [], defaultChannels: defaults, quietStart: p?.quietStart ?? null, quietEnd: p?.quietEnd ?? null, mutedCategories: p?.mutedCategories ?? [] });
}));
myNotificationsRouter.put("/notification-preferences", wrap(async (req, res) => {
  const b = z.object({
    channels: z.array(z.enum(EXTERNAL_CHANNELS as [string, ...string[]])).max(4).refine((a) => new Set(a).size === a.length),
    quietStart: hhmm.nullable(), quietEnd: hhmm.nullable(),
    // رسائل الحساب (إعادة كلمة المرور) مينفعش تتكتم
    mutedCategories: z.array(z.enum(MUTABLE_CATEGORIES as [string, ...string[]])).max(3),
  }).parse(req.body);
  if ((b.quietStart === null) !== (b.quietEnd === null)) throw new HttpError(400, "invalid_quiet_hours", "حدّد بداية ونهاية ساعات الهدوء معًا", "Set both quiet hours start and end");
  await prisma.notificationPreference.upsert({ where: { recipientType_recipientId: { recipientType: "user", recipientId: req.user.id } }, update: b, create: { ...b, recipientType: "user", recipientId: req.user.id, orgId: req.user.orgId } });
  res.json({ ok: true });
}));

myNotificationsRouter.post("/push-devices", wrap(async (req, res) => {
  const b = z.object({ token: z.string().min(10).max(500), platform: z.enum(["ios", "android", "web"]) }).parse(req.body);
  // نفس الجهاز لو سجّل دخول بحساب تاني بينتقل للحساب الجديد
  await prisma.pushDevice.upsert({ where: { token: b.token }, update: { userId: req.user.id, orgId: req.user.orgId, platform: b.platform, lastSeenAt: new Date() }, create: { ...b, userId: req.user.id, orgId: req.user.orgId } });
  res.status(201).json({ ok: true });
}));
myNotificationsRouter.delete("/push-devices/:token", wrap(async (req, res) => {
  await prisma.pushDevice.deleteMany({ where: { token: req.params.token, userId: req.user.id } });
  res.json({ ok: true });
}));

// ---------- إرسال ومتابعة التسليم للإدارة والمعلم (/api/admin/notifications) ----------
export const adminNotificationsRouter = Router();
adminNotificationsRouter.use(authUser);

adminNotificationsRouter.post("/broadcast", requirePermission("notification.send"), wrap(async (req, res) => {
  const key = req.header("idempotency-key");
  if (!key || key.length < 8 || key.length > 100) throw new HttpError(400, "idempotency_key_required", "مفتاح التكرار مطلوب (من 8 إلى 100 حرف)", "Idempotency key required (8 to 100 characters)");
  const b = z.object({
    title: z.string().min(2).max(150), body: z.string().min(2).max(2000),
    to: z.enum(["guardians", "students", "both", "teachers"]),
    sectionIds: z.array(z.string()).max(100).optional(), unitId: z.string().optional(), schoolId: z.string().optional(),
  }).parse(req.body);

  // نفس الطلب مرتين = نفس الدفعة من غير إرسال تاني
  const dup = await prisma.notificationBatch.findUnique({ where: { orgId_idempotencyKey: { orgId: req.user.orgId, idempotencyKey: key } } });
  if (dup) return res.json({ ok: true, replay: true, result: { batchId: dup.id, recipients: dup.recipientCount } });

  // سقف الإرسال لكل مستخدم في الساعة (مدرسة كاملة ورا IP واحد، فالسقف بالمستخدم مش بالـIP)
  const maxPerHour = await getSetting<number>("notifications.maxBroadcastsPerHour", 20);
  const recent = await prisma.notificationBatch.count({ where: { orgId: req.user.orgId, createdBy: req.user.id, createdAt: { gt: new Date(Date.now() - 3600e3) } } });
  if (recent >= maxPerHour) throw new HttpError(429, "broadcast_rate_limited", "تجاوزت حد الإرسال في الساعة", "Hourly broadcast limit reached");

  const aud = await resolveAudience(req, b);
  const batch = await prisma.notificationBatch.create({ data: { orgId: req.user.orgId, schoolId: aud.schoolId, type: "announcement.sent", category: "announcement", title: b.title, body: b.body, createdBy: req.user.id, idempotencyKey: key, audience: { to: b.to, sectionIds: b.sectionIds, unitId: b.unitId }, recipientCount: aud.recipients.length } });
  await notify({ orgId: req.user.orgId, recipients: aud.recipients, type: "announcement.sent", category: "announcement", title: b.title, body: b.body, batchId: batch.id });
  await audit(req, { action: "notification_batch.sent", schoolId: aud.schoolId, targetType: "NotificationBatch", targetId: batch.id, meta: { recipients: aud.recipients.length, to: b.to } });
  nudge();
  res.status(201).json({ ok: true, replay: false, result: { batchId: batch.id, recipients: aud.recipients.length } });
}));

adminNotificationsRouter.get("/batches", requirePermission("notification.view"), wrap(async (req, res) => {
  const { take, skip } = paging(req, 20);
  // المعلم بيشوف دفعاته بس، والإدارة كل دفعات المؤسسة (في نطاقها)
  const where: any = { orgId: req.user.orgId, ...(req.user.permissions.has("student.manage") ? (req.user.schoolId ? { schoolId: req.user.schoolId } : {}) : { createdBy: req.user.id }) };
  const [items, total] = await Promise.all([prisma.notificationBatch.findMany({ where, orderBy: { createdAt: "desc" }, take, skip, select: { id: true, title: true, recipientCount: true, createdAt: true, createdBy: true } }), prisma.notificationBatch.count({ where })]);
  res.json(listOf(items, total));
}));

async function batchFor(req: any) {
  const b = await prisma.notificationBatch.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  const manager = req.user.permissions.has("student.manage");
  if (!b || (!manager && b.createdBy !== req.user.id) || (manager && req.user.schoolId && b.schoolId !== req.user.schoolId)) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  return b;
}

// «الرسالة دي وصلت لمين ومين لأ ولسه ليه»: ملخص بالنتائج وبالقنوات
adminNotificationsRouter.get("/batches/:id", requirePermission("notification.view"), wrap(async (req, res) => {
  const batch = await batchFor(req);
  const rows = await prisma.notificationDelivery.findMany({ where: { notification: { batchId: batch.id } }, select: { notificationId: true, channel: true, status: true } });
  const byN = new Map<string, { channel: string; status: string }[]>();
  for (const r of rows) byN.set(r.notificationId, [...(byN.get(r.notificationId) ?? []), r]);
  const outcomes: Record<string, number> = { read: 0, delivered: 0, sent: 0, pending: 0, in_app_only: 0 };
  for (const d of byN.values()) outcomes[outcomeOf(d)]!++;
  const channels: Record<string, Record<string, number>> = {};
  for (const r of rows) { channels[r.channel] ??= {}; channels[r.channel]![r.status] = (channels[r.channel]![r.status] ?? 0) + 1; }
  res.json({ id: batch.id, title: batch.title, createdAt: batch.createdAt, recipients: batch.recipientCount, outcomes, channels });
}));

adminNotificationsRouter.get("/batches/:id/recipients", requirePermission("notification.view"), wrap(async (req, res) => {
  const batch = await batchFor(req);
  const { take, skip } = paging(req);
  const outcome = typeof req.query.outcome === "string" ? req.query.outcome : null;
  const all = await prisma.notification.findMany({ where: { batchId: batch.id }, include: { recipient: { select: { id: true, name: true, kind: true } }, deliveries: { select: { id: true, channel: true, status: true, attempts: true, lastError: true, deliveredAt: true, sentAt: true, readAt: true } } }, orderBy: { createdAt: "asc" } });
  const shaped = all.map((n) => ({ notificationId: n.id, recipient: n.recipient, outcome: outcomeOf(n.deliveries), deliveries: n.deliveries }));
  const filtered = outcome ? shaped.filter((s) => s.outcome === outcome) : shaped;
  res.json(listOf(filtered.slice(skip, skip + take), filtered.length));
}));

adminNotificationsRouter.get("/deliveries/:id/events", requirePermission("notification.view"), wrap(async (req, res) => {
  const d = await prisma.notificationDelivery.findFirst({ where: { id: req.params.id, orgId: req.user.orgId }, include: { notification: { select: { batchId: true } } } });
  if (!d?.notification.batchId) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  req.params.id = d.notification.batchId; await batchFor(req); // نفس قواعد رؤية الدفعة
  res.json(listOf(await prisma.notificationDeliveryEvent.findMany({ where: { deliveryId: d.id }, orderBy: { at: "asc" } })));
}));

adminNotificationsRouter.post("/deliveries/:id/retry", requirePermission("notification.send"), wrap(async (req, res) => {
  const d = await prisma.notificationDelivery.findFirst({ where: { id: req.params.id, orgId: req.user.orgId }, include: { notification: { select: { batchId: true } } } });
  if (!d?.notification.batchId) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  req.params.id = d.notification.batchId; await batchFor(req);
  const ok = await retryDelivery(d.id);
  if (!ok) throw new HttpError(409, "not_retryable", "التسليم ليس في حالة فشل", "Delivery is not in a failed state");
  await audit(req, { action: "notification_delivery.retried", targetType: "NotificationDelivery", targetId: d.id });
  nudge();
  res.json({ ok: true });
}));

// نسبة أولياء الأمور اللي وصلتلهم رسالة فعلًا (بتأكيد المزوّد أو فتح) في آخر فترة
adminNotificationsRouter.get("/stats", requirePermission("notification.view"), wrap(async (req, res) => {
  if (!req.user.permissions.has("student.manage")) throw new HttpError(403, "permission_denied", "ليس لديك صلاحية", "Permission denied");
  const days = Math.min(90, Math.max(1, Number(req.query.days) || 7));
  const since = new Date(Date.now() - days * 864e5);
  const guardians = await prisma.user.count({ where: { orgId: req.user.orgId, kind: "guardian", status: "active", ...(req.user.schoolId ? { schoolId: req.user.schoolId } : {}) } });
  const rows = await prisma.notification.findMany({ where: { orgId: req.user.orgId, createdAt: { gte: since }, recipient: { kind: "guardian" } }, select: { recipientId: true, deliveries: { select: { channel: true, status: true } } } });
  const by = new Map<string, string>();
  const rank = { read: 4, delivered: 3, sent: 2, pending: 1, in_app_only: 0 } as Record<string, number>;
  for (const r of rows) { const o = outcomeOf(r.deliveries); if (rank[o]! >= (rank[by.get(r.recipientId) ?? "in_app_only"] ?? 0)) by.set(r.recipientId, o); }
  const reached = [...by.values()].filter((o) => o === "read" || o === "delivered").length;
  res.json({ days, guardians, withMessages: by.size, reached, reachedPercent: guardians ? Math.round((reached / guardians) * 1000) / 10 : 0 });
}));
