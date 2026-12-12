// عربي وإنجليزي بس. العربي الأول، والواجهة بالعربي الفصحى البسيطة.
export type Locale = "ar" | "en";
let current: Locale = "ar";
const listeners = new Set<() => void>();
export const getLocale = () => current;
export const setLocale = (l: Locale) => { current = l; listeners.forEach((f) => f()); };
export const onLocale = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const t = (ar: string, en: string) => (current === "en" ? en : ar);
export const isRtl = (l: Locale = current) => l === "ar";
export const fmtDate = (v: string | number | Date, l: Locale = current) => new Date(v).toLocaleString(l === "en" ? "en-GB" : "ar-EG", { dateStyle: "medium", timeStyle: "short" });
