import type { Locale } from "./permissions";

// العربي الأول دايمًا. المنصة عربي وإنجليزي بس.
export function t(ar: string, en: string, locale: Locale = "ar"): string {
  return locale === "en" ? en : ar;
}

export function pickLocale(header: string | undefined, fallback: Locale = "ar"): Locale {
  if (!header) return fallback;
  const first = header.split(",")[0]?.trim().toLowerCase() ?? "";
  if (first.startsWith("en")) return "en";
  if (first.startsWith("ar")) return "ar";
  return fallback;
}
