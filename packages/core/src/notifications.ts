/**
 * منطق الإشعارات المشترك (NAMING.md قسم 7د). كود صرف من غير Prisma ولا شبكة:
 * التخزين والـworker لكل منتج في قاعدته، والمزوّدين (SMTP وغيره) بيتسجّلوا من التطبيق.
 */
import type { Locale } from "@lms/shared";

export const NOTIFICATION_CHANNELS = ["in_app", "push", "email", "sms", "whatsapp"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
export const EXTERNAL_CHANNELS: readonly NotificationChannel[] = ["push", "email", "sms", "whatsapp"];

export const NOTIFICATION_CATEGORIES = ["account", "academic", "announcement", "finance"] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const RECIPIENT_TYPES = ["user", "person"] as const;
export type RecipientType = (typeof RECIPIENT_TYPES)[number];

export const DELIVERY_STATUSES = ["queued", "sending", "sent", "delivered", "read", "failed", "bounced", "skipped"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const SKIP_REASONS = ["no_address", "no_consent", "muted_by_user", "provider_not_configured"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/** أقصى مدة يفضل فيها سطر في sending قبل ما يرجع للطابور (دقايق). */
export const STUCK_SENDING_MINUTES = 10;
export const DEFAULT_RETRY_MINUTES: readonly number[] = [1, 5, 30, 120, 720];
export const DEFAULT_CHANNELS: readonly NotificationChannel[] = ["push", "email"];

export function isChannel(v: string): v is NotificationChannel {
  return (NOTIFICATION_CHANNELS as readonly string[]).includes(v);
}

/** قايمة قنوات من نص إعداد (مفصول بفواصل)، بتتجاهل غير المعروف وبترجع الافتراضي لو فاضية. */
export function parseChannels(raw: string | null | undefined): NotificationChannel[] {
  const out: NotificationChannel[] = [];
  for (const p of (raw ?? "").split(",")) {
    const c = p.trim();
    if (isChannel(c) && !out.includes(c)) out.push(c);
  }
  return out.length ? out : [...DEFAULT_CHANNELS];
}

/** مدد الإعادة من نص إعداد مثل "1,5,30"؛ أي قيمة غير صالحة بترجّع الافتراضي كله. */
export function parseRetryMinutes(raw: string | null | undefined): number[] {
  if (!raw || !raw.trim()) return [...DEFAULT_RETRY_MINUTES];
  // نص مفصول بفواصل ("1,5,30") أو مصفوفة JSON ("[1,5,30]")، عشان المنتجين يستخدموا نفس الدالة.
  let list: unknown[];
  if (raw.trim().startsWith("[")) { try { const j = JSON.parse(raw); if (!Array.isArray(j)) return [...DEFAULT_RETRY_MINUTES]; list = j; } catch { return [...DEFAULT_RETRY_MINUTES]; } }
  else list = raw.split(",").map((x) => x.trim());
  const parts = list.map((x) => (typeof x === "number" ? x : Number(x)));
  if (parts.some((n) => !Number.isInteger(n) || n < 1 || n > 10080)) return [...DEFAULT_RETRY_MINUTES];
  return parts;
}

/** بعد كام دقيقة المحاولة الجاية؟ attempts = عدد المحاولات اللي حصلت. null = استُنفدت. */
export function retryDelayMinutes(attempts: number, retry: readonly number[]): number | null {
  if (attempts < 1) return retry[0] ?? null;
  return attempts <= retry.length ? retry[attempts - 1]! : null;
}

// ---- الحالات ----
const STATUS_RANK: Record<DeliveryStatus, number> = {
  queued: 0, sending: 1, skipped: 1, failed: 1, bounced: 1, sent: 2, delivered: 3, read: 4,
};

/** النتيجة المجمّعة للمستلم: read > delivered > sent > pending > in_app_only. */
export type AggregateStatus = "read" | "delivered" | "sent" | "pending" | "in_app_only";
export function aggregateStatus(deliveries: ReadonlyArray<{ channel: NotificationChannel; status: DeliveryStatus }>): AggregateStatus {
  const ext = deliveries.filter((d) => d.channel !== "in_app");
  if (ext.some((d) => d.status === "read")) return "read";
  if (ext.some((d) => d.status === "delivered")) return "delivered";
  if (ext.some((d) => d.status === "sent")) return "sent";
  if (ext.some((d) => d.status === "queued" || d.status === "sending")) return "pending";
  return "in_app_only";
}

/** إيصال المزوّد idempotent: الحالة بتتقدّم بس، وفشل متأخر مايمسحش تسليم أو قراءة. */
export function applyReceipt(current: DeliveryStatus, incoming: DeliveryStatus): DeliveryStatus {
  if (STATUS_RANK[incoming] > STATUS_RANK[current]) return incoming;
  // bounced بعد sent معناها المزوّد رجّع الرسالة، ومسموحة بس قبل التسليم
  if (incoming === "bounced" && STATUS_RANK[current] <= STATUS_RANK.sent) return "bounced";
  return current;
}

// ---- ساعات الهدوء ----
export function isHHMM(v: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
}
function toMinutes(hhmm: string): number {
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
}
/** دقيقة اليوم بتوقيت المنطقة. بترجع null لو المنطقة غلط. */
export function minuteOfDay(at: Date, timeZone: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
    const h = Number(parts.find((p) => p.type === "hour")?.value);
    const m = Number(parts.find((p) => p.type === "minute")?.value);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
  } catch {
    return null;
  }
}
/**
 * لو الوقت جوه ساعات الهدوء بترجع وقت نهايتها (Date)، وإلا null.
 * الفترة ممكن تعدّي منتصف الليل (22:00 → 07:00). بداية = نهاية معناها مفيش هدوء.
 */
export function quietUntil(at: Date, quietStart: string | null, quietEnd: string | null, timeZone: string): Date | null {
  if (!quietStart || !quietEnd || !isHHMM(quietStart) || !isHHMM(quietEnd) || quietStart === quietEnd) return null;
  const now = minuteOfDay(at, timeZone);
  if (now === null) return null;
  const s = toMinutes(quietStart), e = toMinutes(quietEnd);
  const inside = s < e ? now >= s && now < e : now >= s || now < e;
  if (!inside) return null;
  const wait = (e - now + 1440) % 1440 || 1440;
  return new Date(at.getTime() + wait * 60_000);
}

// ---- تقييم خطة القنوات ----
export interface PlanInput {
  category: NotificationCategory;
  /** القنوات المطلوبة بالترتيب، أو افتراضي المؤسسة. */
  channels: readonly NotificationChannel[];
  recipientType: RecipientType;
  prefs?: { channels?: readonly NotificationChannel[] | null; mutedCategories?: readonly string[] | null; quietStart?: string | null; quietEnd?: string | null } | null;
  /** عناوين المستلم المتاحة لكل قناة (توكن push، إيميل، تليفون). */
  addresses: Partial<Record<NotificationChannel, readonly string[]>>;
  /** موافقة communications (إجبارية لولي الأمر على الرسائل الخارجية). */
  hasCommunicationsConsent: boolean;
  /** هل المزوّد متسجّل للقناة؟ */
  providerConfigured: (c: NotificationChannel) => boolean;
  now: Date;
  timeZone: string;
}
export interface PlannedChannel { channel: NotificationChannel; to: string[] }
export interface PlanResult {
  plan: PlannedChannel[];
  skipped: Array<{ channel: NotificationChannel; reason: SkipReason }>;
  /** لو متحدّد، الرسائل الخارجية ماتتبعتش قبله (ساعات هدوء). in_app مش بيتأجّل. */
  deferUntil: Date | null;
}

export function planChannels(input: PlanInput): PlanResult {
  const bypass = input.category === "account"; // الحساب (كلمة سر، أمان) بيتخطى الكتم والموافقة والهدوء
  const preferred = input.prefs?.channels?.length ? input.prefs.channels : input.channels;
  const wanted = [...new Set<NotificationChannel>(["in_app", ...preferred])];
  const muted = !bypass && !!input.prefs?.mutedCategories?.includes(input.category);
  const plan: PlannedChannel[] = [];
  const skipped: PlanResult["skipped"] = [];
  for (const channel of wanted) {
    if (channel === "in_app") { plan.push({ channel, to: [] }); continue; }
    if (muted) { skipped.push({ channel, reason: "muted_by_user" }); continue; }
    if (!bypass && input.recipientType === "person" && !input.hasCommunicationsConsent) { skipped.push({ channel, reason: "no_consent" }); continue; }
    const to = [...(input.addresses[channel] ?? [])];
    if (!to.length) { skipped.push({ channel, reason: "no_address" }); continue; }
    if (!input.providerConfigured(channel)) { skipped.push({ channel, reason: "provider_not_configured" }); continue; }
    plan.push({ channel, to });
  }
  const deferUntil = bypass || plan.every((p) => p.channel === "in_app")
    ? null
    : quietUntil(input.now, input.prefs?.quietStart ?? null, input.prefs?.quietEnd ?? null, input.timeZone);
  return { plan, skipped, deferUntil };
}

// ---- المزوّدين ----
export interface SendRequest {
  channel: NotificationChannel;
  to: string[];
  title: string;
  body: string;
  locale: Locale;
  notificationId: string;
  deliveryId: string;
}
export type SendResult = { ok: true; providerMessageId: string; delivered?: boolean } | { ok: false; permanent: boolean; error: string };
export interface NotificationProvider {
  name: string;
  send(req: SendRequest): Promise<SendResult>;
}
const providers = new Map<NotificationChannel, NotificationProvider>();
export function setProvider(channel: NotificationChannel, provider: NotificationProvider | null): void {
  if (provider) providers.set(channel, provider); else providers.delete(channel);
}
export function getProvider(channel: NotificationChannel): NotificationProvider | undefined { return providers.get(channel); }
export function isProviderConfigured(channel: NotificationChannel): boolean { return channel === "in_app" || providers.has(channel); }

export type AttemptOutcome =
  | { kind: "sent"; status: "sent" | "delivered"; provider: string; providerMessageId: string }
  | { kind: "retry"; error: string; provider: string; nextAttemptAt: Date }
  | { kind: "failed"; error: string; provider: string };

/**
 * محاولة إرسال واحدة وقرار اللي بعدها. attempts = عدد المحاولات قبل دي.
 * فشل مؤقت = إعادة بحسب الجدول، ودايم أو استنفاد المحاولات = failed (والقناة اللي بعدها في الخطة بيقررها الـworker).
 */
export async function attemptDelivery(req: SendRequest, attempts: number, retry: readonly number[], now: Date = new Date()): Promise<AttemptOutcome> {
  const provider = getProvider(req.channel);
  if (!provider) return { kind: "failed", error: "provider_not_configured", provider: "" };
  let res: SendResult;
  try {
    res = await provider.send(req);
  } catch (e) {
    res = { ok: false, permanent: false, error: e instanceof Error ? e.message.slice(0, 300) : "send_error" };
  }
  if (res.ok) return { kind: "sent", status: res.delivered ? "delivered" : "sent", provider: provider.name, providerMessageId: res.providerMessageId };
  const delay = res.permanent ? null : retryDelayMinutes(attempts + 1, retry);
  if (delay === null) return { kind: "failed", error: res.error, provider: provider.name };
  return { kind: "retry", error: res.error, provider: provider.name, nextAttemptAt: new Date(now.getTime() + delay * 60_000) };
}

// ---- القوالب ----
export interface NotificationTemplate {
  category: NotificationCategory;
  /** تظهر في صندوق الإشعارات جوه التطبيق؟ */
  inApp: boolean;
  render(data: Record<string, unknown>, locale: Locale): { title: string; body: string };
}
const templates = new Map<string, NotificationTemplate>();
/** النوع بصيغة `<كيان>.<فعل>` (invoice.due). تسجيل نفس النوع مرتين غلط عشان مايتبدّلش من غير قصد. */
export function registerTemplate(type: string, tpl: NotificationTemplate): void {
  if (!/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/.test(type)) throw new Error(`نوع إشعار غير صالح: ${type}`);
  if (templates.has(type)) throw new Error(`نوع الإشعار مسجّل قبل كده: ${type}`);
  templates.set(type, tpl);
}
export function getTemplate(type: string): NotificationTemplate | undefined { return templates.get(type); }
export function renderNotification(type: string, data: Record<string, unknown>, locale: Locale) {
  const tpl = templates.get(type);
  if (!tpl) throw new Error(`نوع إشعار غير مسجّل: ${type}`);
  return { category: tpl.category, inApp: tpl.inApp, ...tpl.render(data, locale) };
}
