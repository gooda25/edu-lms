export function jwtSecret(): string {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 16) throw new Error("JWT_SECRET مطلوب (16 حرف على الأقل)");
  return s;
}
export const ACCESS_TTL_SEC = 15 * 60;
export const REFRESH_TTL_DAYS = 30;
export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;
export const OWNER_SESSION_SEC = 2 * 60 * 60;
export const REFRESH_COOKIE = "lms_rt";
export const OWNER_COOKIE = "lms_owner";
export const isProd = () => process.env.NODE_ENV === "production";

// مفتاح توقيع أوامر المالك منفصل عن سر الجلسات (تسريب واحد ميفتحش التاني). في التطوير والاختبار بنرجع لسر الجلسات.
export function signingSecret(): string {
  const s = process.env.SIGNING_SECRET;
  if (s && s.length >= 16) return s;
  if (isProd()) throw new Error("SIGNING_SECRET مطلوب في الإنتاج (16 حرف على الأقل)");
  return jwtSecret();
}
