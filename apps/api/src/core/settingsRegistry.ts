import { prisma } from "./db";

/**
 * سجل إعدادات المنصة (جدول platform_settings). نفس شكل وأسماء سجل SMS، فلوحة المالك الأم تدير المفاتيح المشتركة بنفس الاسم والنوع.
 * الكود بيعرّف المفتاح ونوعه وافتراضيه، والقيمة الفعلية بتتظبط من لوحة المالك. أي رقم بيخص المدارس بيتعرّف هنا، مش ثابت في الكود.
 * `shared: true` = نفس المفتاح والنوع عند SMS (الافتراضي ممكن يختلف ويتظبط من اللوحة). غير كده خاص بـLMS.
 */
export type SettingDef =
  | { type: "int"; default: number; min: number; max: number; ar: string; en: string; shared?: boolean }
  | { type: "bool"; default: boolean; ar: string; en: string; shared?: boolean }
  | { type: "string"; default: string; ar: string; en: string; shared?: boolean; pattern?: RegExp }
  | { type: "json"; default: unknown; ar: string; en: string; shared?: boolean };

const BASE_SETTINGS = {
  // الدخول والجلسات (مشترك)
  "auth.accessTokenMinutes": { type: "int", default: 15, min: 5, max: 120, ar: "مدة توكن الدخول (دقيقة)", en: "Access token minutes", shared: true },
  "auth.refreshTokenDays": { type: "int", default: 30, min: 1, max: 90, ar: "مدة التجديد (يوم)", en: "Refresh token days", shared: true },
  "auth.maxFailedLogins": { type: "int", default: 5, min: 3, max: 30, ar: "محاولات الدخول الفاشلة قبل القفل", en: "Failed logins before lockout", shared: true },
  "auth.lockoutMinutes": { type: "int", default: 15, min: 1, max: 1440, ar: "مدة القفل (دقيقة)", en: "Lockout minutes", shared: true },
  "auth.inviteDays": { type: "int", default: 7, min: 1, max: 30, ar: "صلاحية رابط الدعوة (يوم)", en: "Invite link days" },
  "import.maxRows": { type: "int", default: 5000, min: 10, max: 50000, ar: "أقصى عدد صفوف في ملف الاستيراد", en: "Max rows per import file", shared: true },
  "consent.version": { type: "string", default: "unreviewed", ar: "إصدار نص موافقة ولي الأمر", en: "Guardian consent text version" },
  // الملفات
  "files.maxUploadMb": { type: "int", default: 200, min: 1, max: 5000, ar: "أقصى حجم لملف محتوى (ميجا)", en: "Max content upload (MB)" },
  "files.maxLostFoundMb": { type: "int", default: 15, min: 1, max: 100, ar: "أقصى حجم لصورة غرض مفقود (ميجا)", en: "Max lost and found photo (MB)" },
  "files.maxMagazineMb": { type: "int", default: 100, min: 1, max: 2000, ar: "أقصى حجم لملف في المجلة (ميجا)", en: "Max magazine media file (MB)" },
  "files.maxSubmissionMb": { type: "int", default: 25, min: 1, max: 1000, ar: "أقصى حجم لملف تسليم (ميجا)", en: "Max submission file (MB)" },
  // الإشعارات والرسائل (مشترك)
  "notifications.defaultChannels": { type: "string", default: "push,email", ar: "قنوات الإشعارات الافتراضية (مفصولة بفاصلة)", en: "Default notification channels", shared: true },
  "notifications.retryMinutes": { type: "string", default: "1,5,30,120,720", ar: "مدد إعادة محاولة الإرسال بالدقائق", en: "Delivery retry minutes", shared: true },
  "notifications.maxBroadcastsPerHour": { type: "int", default: 20, min: 1, max: 1000, ar: "أقصى إعلانات جماعية في الساعة للمستخدم", en: "Max broadcasts per user per hour" },
  "notifications.providers": { type: "json", default: {}, ar: "مزوّدو الإشعارات المختارون", en: "Selected notification providers" },
  "notifications.providerConfig": { type: "json", default: {}, ar: "إعدادات مزوّدي الإشعارات (غير السرية)", en: "Notification provider settings (non-secret)" },
  "messaging.defaultCountryCode": { type: "string", default: "20", ar: "كود الدولة الافتراضي لأرقام الجوال المحلية (بدون +)", en: "Default country code for local phone numbers", shared: true, pattern: /^\d{1,4}$/ },
  "messaging.maxPerHour": { type: "int", default: 30, min: 1, max: 1000, ar: "أقصى رسائل في الساعة للمستخدم", en: "Max messages per user per hour" },
  // التكامل (مشترك)
  "integration.retryMinutes": { type: "string", default: "1,5,30,120,720,1440", ar: "مدد إعادة تسليم الأحداث للمنتجات التانية (دقائق)", en: "Event delivery retry minutes", shared: true },
  "integration.timeoutSeconds": { type: "int", default: 10, min: 1, max: 60, ar: "مهلة طلب تسليم الحدث (ثانية)", en: "Event delivery timeout (s)", shared: true },
  "integration.batchSize": { type: "int", default: 50, min: 1, max: 500, ar: "عدد تسليمات الأحداث في كل دورة", en: "Event deliveries per cycle", shared: true },
  // الإتقان (حدود المستويات بالنسبة المئوية، بتتظبط من لوحة المالك)
  "mastery.proficientPercent": { type: "int", default: 70, min: 1, max: 100, ar: "نسبة الإتقان (متقن)", en: "Proficient percent" },
  "mastery.developingPercent": { type: "int", default: 40, min: 0, max: 99, ar: "نسبة الاقتراب من الإتقان (في تقدّم)", en: "Developing percent" },
  // النقاط (قيم الأحداث بتتظبط من لوحة المالك)
  "gamification.pointsLesson": { type: "int", default: 5, min: 0, max: 1000, ar: "نقاط إكمال درس", en: "Points per lesson" },
  "gamification.pointsSubmission": { type: "int", default: 10, min: 0, max: 1000, ar: "نقاط تسليم تكليف في موعده", en: "Points per on-time submission" },
  "gamification.pointsLateSubmission": { type: "int", default: 5, min: 0, max: 1000, ar: "نقاط تسليم متأخر", en: "Points per late submission" },
  "gamification.pointsQuiz": { type: "int", default: 10, min: 0, max: 1000, ar: "نقاط إكمال اختبار", en: "Points per quiz" },
  // كشف التشابه (إشارة للمعلم مش حكم)
  "similarity.flagPercent": { type: "int", default: 60, min: 10, max: 100, ar: "نسبة التشابه اللي تظهر كتنبيه للمعلم", en: "Similarity percent shown as a flag" },
  // المساعد الذكي (مقفول افتراضيًا، والمفتاح السري في Coolify مش هنا)
  "ai.enabled": { type: "bool", default: false, ar: "تفعيل المساعد الذكي على مستوى المنصة", en: "Enable the AI assistant platform-wide" },
  "ai.dailyAdmin": { type: "int", default: 25, min: 1, max: 10000, ar: "أسئلة المساعد الذكي لكل أدمن أو معلم في اليوم", en: "AI questions per admin or teacher per day", shared: true },
  "ai.dailyStudent": { type: "int", default: 10, min: 1, max: 10000, ar: "أسئلة المساعد الذكي لكل طالب في اليوم", en: "AI questions per student per day", shared: true },
  "ai.dailySchool": { type: "int", default: 250, min: 1, max: 1000000, ar: "أسئلة المساعد الذكي للمؤسسة كلها في اليوم", en: "AI questions per organization per day", shared: true },
  // حدود المفقودات والمجلة والاختبارات والشارات (كانت ثابتة في الكود)
  "lostFound.publicClaimsPer15Min": { type: "int", default: 5, min: 1, max: 1000, ar: "طلبات الاستلام العامة المسموحة لكل IP كل 15 دقيقة", en: "Public claims allowed per IP per 15 minutes" },
  "lostFound.maxOpenClaimsPerItem": { type: "int", default: 20, min: 1, max: 1000, ar: "أقصى طلبات مفتوحة على غرض واحد", en: "Max open claims per item" },
  "lostFound.maxPhotos": { type: "int", default: 4, min: 1, max: 20, ar: "أقصى صور للغرض المفقود", en: "Max photos per lost item" },
  "magazine.maxPostMedia": { type: "int", default: 12, min: 1, max: 50, ar: "أقصى صور وفيديو للخبر الواحد", en: "Max media files per post" },
  "gamification.lessonsBadgeCount": { type: "int", default: 10, min: 1, max: 1000, ar: "عدد الدروس لشارة «قارئ نشيط»", en: "Lessons for the active learner badge" },
  "gamification.onTimeBadgeCount": { type: "int", default: 5, min: 1, max: 1000, ar: "عدد التسليمات في الموعد لشارة الالتزام", en: "On-time submissions for the on-time badge" },
  "quiz.graceSeconds": { type: "int", default: 10, min: 0, max: 120, ar: "سماح تأخر الشبكة عند تسليم الاختبار (ثانية)", en: "Network grace when submitting a quiz (s)" },
  // البيزنس (تعريف «قليل الاستخدام»)
  "business.lowUsageUsers": { type: "int", default: 5, min: 1, max: 10000, ar: "مؤسسة بمستخدمين أقل من كده تعتبر قليلة الاستخدام", en: "Fewer users than this counts as low usage" },
  "business.lowUsageDays": { type: "int", default: 30, min: 1, max: 365, ar: "مؤسسة من غير نشاط خلال كام يوم تعتبر قليلة الاستخدام", en: "No activity in this many days counts as low usage" },
  "business.expiringDays": { type: "int", default: 30, min: 1, max: 365, ar: "تنبيه الترخيص اللي بينتهي خلال كام يوم", en: "Warn about licenses expiring within this many days" },
  // الأكاديمي
  "academic.presets": { type: "json", default: [], ar: "قوالب الصفوف حسب المنهج والدولة", en: "Grade presets by curriculum and country" },
  "grades.defaultScale": { type: "json", default: null, ar: "مقياس الحروف الافتراضي للمنصة", en: "Platform default letter scale" },
  "promotion.defaults": { type: "json", default: {}, ar: "سياسة الترقية السنوية الافتراضية (auto وpassPercent وmaxFailedSubjects)", en: "Default annual promotion policy" },
  "digest.weeklyEnabled": { type: "bool", default: false, ar: "الملخص الأسبوعي لأولياء الأمور", en: "Weekly guardian digest" },
  "digest.weekday": { type: "int", default: 4, min: 0, max: 6, ar: "يوم الملخص الأسبوعي (0 = الأحد)", en: "Digest weekday (0 = Sunday)" },
  "digest.hour": { type: "int", default: 18, min: 0, max: 23, ar: "ساعة الملخص الأسبوعي بتوقيت المؤسسة", en: "Digest hour (org time)" },
  "alerts.lowGradePercent": { type: "int", default: 0, min: 0, max: 100, ar: "تنبيه الدرجة المنخفضة تحت نسبة (0 = مقفول)", en: "Low grade alert threshold (0 = off)" },
  "alerts.missedDeadline": { type: "bool", default: false, ar: "تنبيه التسليم الفائت", en: "Missed deadline alert" },
  "trial.defaults": { type: "json", default: {}, ar: "افتراضيات الترخيص التجريبي", en: "Trial license defaults" },
} as const satisfies Record<string, SettingDef>;

// موديل كل مزوّد ذكاء اصطناعي من لوحة المالك (فاضي = الموديل الافتراضي المدمج). نفس أسماء مكتباتي: llm.model.<مزوّد>
export const LLM_PROVIDER_NAMES = ["groq", "gemini", "openrouter", "cloudflare", "mistral", "scaleway", "github", "sambanova", "nvidia", "cohere", "huggingface", "cerebras"] as const;
export type LlmProviderName = (typeof LLM_PROVIDER_NAMES)[number];
const LLM_MODELS = Object.fromEntries(LLM_PROVIDER_NAMES.map((n) => [`llm.model.${n}`, { type: "string", default: "", ar: `موديل ${n} (فاضي = الافتراضي)`, en: `${n} model (empty = default)` }])) as unknown as Record<`llm.model.${LlmProviderName}`, { type: "string"; default: string; ar: string; en: string }>;
export const SETTINGS = { ...BASE_SETTINGS, ...LLM_MODELS } satisfies Record<string, SettingDef>;
export type SettingKey = keyof typeof SETTINGS;
export const isSettingKey = (k: string): k is SettingKey => Object.prototype.hasOwnProperty.call(SETTINGS, k);

// تحقق من قيمة قبل الحفظ
export function parseSetting(key: SettingKey, raw: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  const def: SettingDef = SETTINGS[key];
  if (def.type === "int") {
    const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
    return typeof n === "number" && Number.isInteger(n) && n >= def.min && n <= def.max ? { ok: true, value: n } : { ok: false, error: `قيمة غير صالحة (${def.min} إلى ${def.max})` };
  }
  if (def.type === "bool") return raw === true || raw === "true" ? { ok: true, value: true } : raw === false || raw === "false" ? { ok: true, value: false } : { ok: false, error: "قيمة غير صالحة" };
  if (def.type === "string") return typeof raw === "string" && raw.length <= 500 && (!def.pattern || def.pattern.test(raw)) ? { ok: true, value: raw } : { ok: false, error: "قيمة غير صالحة" };
  return raw !== undefined && JSON.stringify(raw)?.length <= 100_000 ? { ok: true, value: raw } : { ok: false, error: "قيمة غير صالحة" };
}

// قراءة قيمة بنوعها مع الافتراضي. القيمة المخزّنة التالفة (نوع غلط) بترجع للافتراضي بدل ما توقع الطلب.
export async function cfg<K extends SettingKey>(key: K): Promise<(typeof SETTINGS)[K]["default"]> {
  const def = SETTINGS[key];
  const row = await prisma.platformSetting.findUnique({ where: { key } });
  if (!row) return def.default;
  const r = parseSetting(key, row.value);
  return (r.ok ? r.value : def.default) as (typeof SETTINGS)[K]["default"];
}
// مدد الإعادة بالدقائق: النص "1,5,30" أو المصفوفة [1,5,30] (الشكلين مقبولين بين المنتجين)
export function minutesList(raw: unknown, fallback: number[]): number[] {
  const parts = Array.isArray(raw) ? raw : typeof raw === "string" ? (raw.trim().startsWith("[") ? safeJson(raw) : raw.split(",")) : null;
  if (!Array.isArray(parts) || !parts.length) return fallback;
  const nums = parts.map((x) => (typeof x === "number" ? x : Number(String(x).trim())));
  return nums.every((n) => Number.isInteger(n) && n >= 1 && n <= 10080) ? nums : fallback;
}
const safeJson = (s: string): unknown => { try { return JSON.parse(s); } catch { return null; } };
