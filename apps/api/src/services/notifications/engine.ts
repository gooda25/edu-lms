import crypto from "node:crypto";
import { prisma } from "../../core/db";
import { getSetting } from "../../core/settings";
import { DEFAULT_CHANNELS as CORE_DEFAULT_CHANNELS, DEFAULT_RETRY_MINUTES, STUCK_SENDING_MINUTES, retryDelayMinutes } from "@lms/core";
import { EXTERNAL_CHANNELS, getProvider, type Channel } from "./providers";
import type { Category } from "./templates";

// الافتراضيات من النواة المشتركة (الـSMS بيكلّف فمش افتراضي)
const DEFAULT_CHANNELS: Channel[] = [...CORE_DEFAULT_CHANNELS];
const DEFAULT_RETRY_MIN = [...DEFAULT_RETRY_MINUTES];
const STUCK_MIN = STUCK_SENDING_MINUTES;

export type Recipient = { id: string; email: string; phone: string | null; locale: string; kind: string };
type Ctx = { user: Recipient; tz: string; channels: Channel[]; quietStart: string | null; quietEnd: string | null; muted: string[]; devices: string[]; hasCommsConsent: boolean };
type DeliveryRow = { id: string; notificationId: string; orgId: string; channel: string; status: string; nextAttemptAt: Date | null; lastError: string | null; failedAt?: Date | null; deliveredAt?: Date | null };
type EventRow = { id: string; deliveryId: string; at: Date; status: string; detail: object | null };
const uid = () => crypto.randomUUID();

// ---------- هل التوقيت جوه ساعات الهدوء؟ (بتوقيت المؤسسة) ----------
function localMinutes(d: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  return Number(parts.find((p) => p.type === "hour")!.value) * 60 + Number(parts.find((p) => p.type === "minute")!.value);
}
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export function quietUntil(now: Date, tz: string, start: string | null, end: string | null): Date | null {
  if (!start || !end || start === end) return null;
  const cur = localMinutes(now, tz), s = toMin(start), e = toMin(end);
  const inside = s < e ? cur >= s && cur < e : cur >= s || cur < e; // نافذة بتعدّي نص الليل
  if (!inside) return null;
  const wait = (e - cur + 1440) % 1440 || 1440;
  return new Date(now.getTime() + wait * 60000 - (now.getUTCSeconds() * 1000 + now.getUTCMilliseconds()));
}

// ---------- تحميل سياق المستلمين دفعة واحدة ----------
async function loadContexts(orgId: string, userIds: string[]): Promise<Map<string, Ctx>> {
  const [org, users, prefs, devices, consents, defaults] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { timezone: true } }),
    prisma.user.findMany({ where: { orgId, id: { in: userIds } }, select: { id: true, email: true, phone: true, locale: true, kind: true } }),
    prisma.notificationPreference.findMany({ where: { recipientType: "user", recipientId: { in: userIds } } }),
    prisma.pushDevice.findMany({ where: { userId: { in: userIds } }, select: { userId: true, token: true } }),
    prisma.consent.findMany({ where: { orgId, guardianId: { in: userIds }, kind: "communications", withdrawnAt: null }, select: { guardianId: true } }),
    getSetting<Channel[]>("notifications.defaultChannels", DEFAULT_CHANNELS),
  ]);
  const pref = new Map(prefs.map((p) => [p.recipientId, p]));
  const dev = new Map<string, string[]>();
  for (const d of devices) dev.set(d.userId, [...(dev.get(d.userId) ?? []), d.token]);
  const consented = new Set(consents.map((c) => c.guardianId));
  return new Map(users.map((u) => {
    const p = pref.get(u.id);
    const ch = (p?.channels.length ? p.channels : defaults).filter((c): c is Channel => EXTERNAL_CHANNELS.includes(c as Channel));
    return [u.id, { user: u, tz: org.timezone, channels: ch, quietStart: p?.quietStart ?? null, quietEnd: p?.quietEnd ?? null, muted: p?.mutedCategories ?? [], devices: dev.get(u.id) ?? [], hasCommsConsent: u.kind !== "guardian" || consented.has(u.id) }];
  }));
}

// عنوان الإرسال للقناة، أو سبب إنها متتبعتش (skipped)
function addressFor(ctx: Ctx, channel: Channel): { to: string[] } | { skip: string } {
  const u = ctx.user;
  if (channel === "email") return u.email && !u.email.endsWith(".invalid") ? { to: [u.email] } : { skip: "no_address" };
  if (channel === "sms" || channel === "whatsapp") return u.phone ? { to: [u.phone] } : { skip: "no_address" };
  if (channel === "push") return ctx.devices.length ? { to: ctx.devices } : { skip: "no_address" };
  return { skip: "unsupported_channel" };
}

// بيبني صفوف التسليم من فهرس معيّن في خطة القنوات: القنوات اللي تتخطّى بتتسجّل skipped بسببها، وأول قناة صالحة بتتحط في الطابور.
function planFrom(ctx: Ctx, n: { id: string; orgId: string; category: string; channels: string[] }, startIdx: number, now: Date) {
  const deliveries: DeliveryRow[] = [], events: EventRow[] = [];
  const account = n.category === "account";
  for (let i = startIdx; i < n.channels.length; i++) {
    const channel = n.channels[i] as Channel;
    const base = { id: uid(), notificationId: n.id, orgId: n.orgId, channel };
    let skip: string | null = null;
    if (!account && ctx.muted.includes(n.category)) skip = "muted_by_user";
    else if (!account && !ctx.hasCommsConsent) skip = "no_consent";
    else { const a = addressFor(ctx, channel); if ("skip" in a) skip = a.skip; }
    if (skip) {
      deliveries.push({ ...base, status: "skipped", nextAttemptAt: null, lastError: skip });
      events.push({ id: uid(), deliveryId: base.id, at: now, status: "skipped", detail: { reason: skip } });
      continue;
    }
    // ساعات الهدوء: الإرسال الخارجي بيتأجل (الحسابات والأمور الحرجة مبتتأجلش)
    const until = account ? null : quietUntil(now, ctx.tz, ctx.quietStart, ctx.quietEnd);
    deliveries.push({ ...base, status: "queued", nextAttemptAt: until ?? now, lastError: null });
    events.push({ id: uid(), deliveryId: base.id, at: now, status: "queued", detail: until ? { deferredUntil: until.toISOString() } : null });
    break;
  }
  return { deliveries, events };
}

export type NotifyInput = {
  // user بس في LMS. person بتتسجّل في SMS (مستلمين من غير حسابات دخول) وبتتحل من جدول الأشخاص هناك.
  recipientType?: "user";
  orgId: string; recipients: string[]; type: string; category: Category; title: string; body: string;
  data?: object; batchId?: string | null; inApp?: boolean; channels?: Channel[]; now?: Date;
};

// إنشاء الإشعارات لمجموعة مستلمين (دفعة). في التطبيق: بتتسجّل delivered فورًا. الخارجي: queued للطابور.
export async function notify(input: NotifyInput) {
  const now = input.now ?? new Date();
  const ctxs = await loadContexts(input.orgId, [...new Set(input.recipients)]);
  const notifs: any[] = [], deliveries: DeliveryRow[] = [], events: EventRow[] = [];
  for (const id of ctxs.keys()) {
    const ctx = ctxs.get(id)!;
    const channels = input.channels ?? ctx.channels;
    const n = { id: uid(), orgId: input.orgId, recipientType: "user", batchId: input.batchId ?? null, recipientId: id, type: input.type, category: input.category, title: input.title, body: input.body, data: input.data ?? undefined, locale: ctx.user.locale, channels, createdAt: now };
    notifs.push(n);
    if (input.inApp !== false) {
      const d: DeliveryRow & { deliveredAt: Date } = { id: uid(), notificationId: n.id, orgId: n.orgId, channel: "in_app", status: "delivered", nextAttemptAt: null, lastError: null, deliveredAt: now };
      deliveries.push(d); events.push({ id: uid(), deliveryId: d.id, at: now, status: "delivered", detail: null });
    }
    const p = planFrom(ctx, n, 0, now);
    deliveries.push(...p.deliveries); events.push(...p.events);
  }
  await prisma.$transaction(async (tx) => {
    await tx.notification.createMany({ data: notifs });
    await tx.notificationDelivery.createMany({ data: deliveries as any });
    await tx.notificationDeliveryEvent.createMany({ data: events as any });
  }, { timeout: 120000 });
  return { created: notifs.length, ids: notifs.map((n) => n.id) };
}

// ---------- الطابور ----------
async function event(deliveryId: string, status: string, detail?: object, at = new Date()) {
  await prisma.notificationDeliveryEvent.create({ data: { deliveryId, status, detail: detail as any, at } });
}

// قناة بديلة بعد فشل قناة: بنكمّل الخطة من القناة اللي بعدها
async function fallbackFrom(deliveryId: string, now: Date) {
  const d = await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: deliveryId }, include: { notification: true } });
  const idx = d.notification.channels.indexOf(d.channel);
  if (idx < 0 || idx + 1 >= d.notification.channels.length) return;
  const ctx = (await loadContexts(d.orgId, [d.notification.recipientId])).get(d.notification.recipientId);
  if (!ctx) return;
  const p = planFrom(ctx, d.notification, idx + 1, now);
  if (!p.deliveries.length) return;
  // لو القناة اتسجّلت قبل كده (تكرار استدعاء) منكرّرهاش
  const existing = await prisma.notificationDelivery.findMany({ where: { notificationId: d.notificationId, channel: { in: p.deliveries.map((x) => x.channel) } }, select: { channel: true } });
  const have = new Set(existing.map((e) => e.channel));
  const rows = p.deliveries.filter((x) => !have.has(x.channel));
  const ids = new Set(rows.map((r) => r.id));
  await prisma.$transaction(async (tx) => {
    await tx.notificationDelivery.createMany({ data: rows as any });
    await tx.notificationDeliveryEvent.createMany({ data: p.events.filter((e) => ids.has(e.deliveryId)) as any });
  });
}

export async function processDue(opts: { now?: Date; limit?: number } = {}) {
  const now = opts.now ?? new Date();
  const limit = opts.limit ?? 100;
  const retry = await getSetting<number[]>("notifications.retryMinutes", DEFAULT_RETRY_MIN);
  // شغل علق (السيرفر وقع وهو بيبعت): يرجع للطابور
  const stuck = await prisma.$queryRaw<{ id: string }[]>`UPDATE notification_deliveries SET status = 'queued', "nextAttemptAt" = ${now} WHERE status = 'sending' AND "claimedAt" < ${new Date(now.getTime() - STUCK_MIN * 60000)} RETURNING id`;
  for (const s of stuck) await event(s.id, "recovered", { reason: "stuck_in_sending" }, now);
  // أخد الشغل: FOR UPDATE SKIP LOCKED عشان أكتر من نسخة سيرفر متبعتش نفس الرسالة
  const claimed = await prisma.$queryRaw<{ id: string }[]>`UPDATE notification_deliveries SET status = 'sending', "claimedAt" = ${now}, attempts = attempts + 1 WHERE id IN (SELECT id FROM notification_deliveries WHERE status = 'queued' AND "nextAttemptAt" <= ${now} ORDER BY "nextAttemptAt" LIMIT ${limit} FOR UPDATE SKIP LOCKED) RETURNING id`;
  let sent = 0, failed = 0, retried = 0;
  for (let i = 0; i < claimed.length; i += 10) {
    await Promise.all(claimed.slice(i, i + 10).map(async ({ id }) => {
      const r = await sendOne(id, now, retry);
      if (r === "sent") sent++; else if (r === "retry") retried++; else failed++;
    }));
  }
  return { claimed: claimed.length, sent, retried, failed, recovered: stuck.length };
}

async function sendOne(id: string, now: Date, retry: number[]): Promise<"sent" | "retry" | "failed"> {
  const d = await prisma.notificationDelivery.findUniqueOrThrow({ where: { id }, include: { notification: true } });
  const ctx = (await loadContexts(d.orgId, [d.notification.recipientId])).get(d.notification.recipientId);
  const fail = async (error: string, permanent: boolean): Promise<"retry" | "failed"> => {
    const delay = permanent ? null : retryDelayMinutes(d.attempts, retry);
    if (delay !== null) {
      const next = new Date(now.getTime() + delay * 60000);
      await prisma.notificationDelivery.update({ where: { id }, data: { status: "queued", nextAttemptAt: next, lastError: error } });
      await event(id, "retry_scheduled", { attempt: d.attempts, error, nextAttemptAt: next.toISOString() }, now);
      return "retry";
    }
    await prisma.notificationDelivery.update({ where: { id }, data: { status: "failed", failedAt: now, lastError: error, nextAttemptAt: null } });
    await event(id, "failed", { attempt: d.attempts, error, permanent }, now);
    await fallbackFrom(id, now);
    return "failed";
  };
  if (!ctx) return fail("recipient_not_found", true);
  const addr = addressFor(ctx, d.channel as Channel);
  if ("skip" in addr) return fail(addr.skip, true);
  const provider = getProvider(d.channel as Channel);
  if (!provider) return fail("provider_not_configured", true);
  try {
    const res = await provider.send({ channel: d.channel as Channel, to: addr.to, title: d.notification.title, body: d.notification.body, locale: (d.notification.locale === "en" ? "en" : "ar"), notificationId: d.notificationId, deliveryId: id });
    if (!res.ok) return fail(res.error, res.permanent);
    const delivered = !!res.delivered;
    await prisma.notificationDelivery.update({ where: { id }, data: { status: delivered ? "delivered" : "sent", provider: provider.name, providerMessageId: res.providerMessageId, sentAt: now, deliveredAt: delivered ? now : null, lastError: null, nextAttemptAt: null } });
    await event(id, "sent", { attempt: d.attempts, provider: provider.name }, now);
    if (delivered) await event(id, "delivered", { provider: provider.name }, now);
    return "sent";
  } catch (e) {
    return fail(e instanceof Error ? e.message : "provider_error", false); // استثناء غير متوقع = نعيد المحاولة
  }
}

// إيصال من المزوّد (وصلت / ارتدّت / فشلت). متكرر الاستدعاء من غير ضرر (idempotent).
export async function recordReceipt(r: { provider: string; providerMessageId: string; status: "delivered" | "bounced" | "failed" | "read"; error?: string; now?: Date }) {
  const now = r.now ?? new Date();
  const d = await prisma.notificationDelivery.findFirst({ where: { provider: r.provider, providerMessageId: r.providerMessageId } });
  if (!d) return { ok: false as const, reason: "unknown_message" };
  if (r.status === "delivered") {
    if (["delivered", "read"].includes(d.status)) return { ok: true as const, noop: true };
    await prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: "delivered", deliveredAt: now } });
    await event(d.id, "delivered", { provider: r.provider }, now);
  } else if (r.status === "read") {
    if (d.status === "read") return { ok: true as const, noop: true };
    await prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: "read", readAt: now, deliveredAt: d.deliveredAt ?? now } });
    await event(d.id, "read", {}, now);
  } else {
    if (["failed", "bounced"].includes(d.status)) return { ok: true as const, noop: true };
    await prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: r.status, failedAt: now, lastError: r.error ?? r.status } });
    await event(d.id, r.status, { provider: r.provider, error: r.error }, now);
    await fallbackFrom(d.id, now);
  }
  return { ok: true as const };
}

// إعادة محاولة يدوية لتسليم فشل (من الإدارة)
export async function retryDelivery(id: string, now = new Date()) {
  const r = await prisma.notificationDelivery.updateMany({ where: { id, status: { in: ["failed", "bounced"] } }, data: { status: "queued", nextAttemptAt: now, failedAt: null } });
  if (r.count) await event(id, "manual_retry", {}, now);
  return r.count === 1;
}

// الحالة النهائية للمستلم من كل قنواته، بصياغة صادقة: delivered معناها المزوّد أكّد، مش إن الأب قرا
export function outcomeOf(deliveries: { channel: string; status: string }[]): "read" | "delivered" | "sent" | "pending" | "in_app_only" {
  const ext = deliveries.filter((d) => d.channel !== "in_app");
  if (deliveries.some((d) => d.status === "read")) return "read";
  if (ext.some((d) => d.status === "delivered")) return "delivered";
  if (ext.some((d) => d.status === "sent")) return "sent";
  if (ext.some((d) => ["queued", "sending"].includes(d.status))) return "pending";
  return "in_app_only";
}

// حلقة العامل: بتشتغل في السيرفر الحقيقي بس (مش في الاختبارات)
let timer: NodeJS.Timeout | null = null;
export function startWorker(everyMs = 10000, extra?: () => Promise<unknown>) {
  if (timer) return;
  let tick = 0;
  timer = setInterval(() => {
    processDue().catch((e) => console.error("[notifications] worker", e));
    // إيصالات المزوّدين اللي بتتسحب (Expo) كل 12 دورة تقريبًا (دقيقتين)
    if (extra && ++tick % 12 === 0) extra().catch((e) => console.error("[notifications] receipts", e));
  }, everyMs);
  timer.unref();
}
export const nudge = () => { if (timer) setImmediate(() => processDue().catch((e) => console.error("[notifications] nudge", e))); };
