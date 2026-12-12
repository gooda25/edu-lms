// منطق الاختبار على الموبايل (من غير RN): الوقت المتبقي من موعد السيرفر، وتجميع مخالفات الوضع الآمن.
export const remainingSeconds = (deadlineAt: string | null, now: number = Date.now()) => (deadlineAt ? Math.max(0, Math.round((new Date(deadlineAt).getTime() - now) / 1000)) : null);
export const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

export type AppStateName = "active" | "inactive" | "background" | "unknown" | "extension";
/**
 * خروج التطبيق من الأمام أثناء اختبار آمن = مخالفة واحدة لكل خروج (مش لكل تغيّر حالة).
 * أندرويد بيعدّي على inactive ثم background، وiOS بيعدّي على inactive لتنبيهات النظام، فبنعدّ الخروج مرة واحدة لحد ما يرجع active.
 */
export function createBlurCounter(report: () => void) {
  let away = false;
  return (next: AppStateName) => {
    if (next === "active") { away = false; return; }
    if (!away) { away = true; report(); }
  };
}
