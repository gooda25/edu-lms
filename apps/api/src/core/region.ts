// سوق متعدد الدول: العملة وإقامة البيانات والخصوصية بتتحدد لكل مؤسسة من بلدها، وبتتظبط من لوحة المالك.
// الأسماء موحدة مع SMS ومكتباتي (country, currency, locale, dataRegion) و privacyRegime بيتحسب ومبيتخزّنش.
export const GULF = ["SA", "AE", "QA", "KW", "OM", "BH"] as const;
export const EU_COUNTRIES = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"] as const;
export const DATA_REGIONS = ["eg", "sa", "ae", "qa", "kw", "om", "bh", "eu"] as const;
export type DataRegion = (typeof DATA_REGIONS)[number];
export type PrivacyRegime = "eg_law151" | "gulf_pdpl" | "gdpr" | "other";

const CURRENCY: Record<string, string> = { EG: "EGP", SA: "SAR", AE: "AED", QA: "QAR", KW: "KWD", OM: "OMR", BH: "BHD" };
export const defaultCurrency = (country: string) => CURRENCY[country] ?? ((EU_COUNTRIES as readonly string[]).includes(country) ? "EUR" : "USD");
export const defaultDataRegion = (country: string): DataRegion =>
  country === "EG" ? "eg" : (GULF as readonly string[]).includes(country) ? (country.toLowerCase() as DataRegion) : (EU_COUNTRIES as readonly string[]).includes(country) ? "eu" : "eg";
export function privacyRegime(country: string): PrivacyRegime {
  if (country === "EG") return "eg_law151";
  if ((GULF as readonly string[]).includes(country)) return "gulf_pdpl";
  if ((EU_COUNTRIES as readonly string[]).includes(country)) return "gdpr";
  return "other";
}
// بيانات مؤسسة بالشكل اللي بيشوفه الأدمن واللوحة الأم (من غير أي تخزين مكرر)
export const orgProfile = (o: { country: string; currency: string; locale: string; dataRegion: string; nameEn: string | null; timezone: string; calendar: string }) =>
  ({ country: o.country, currency: o.currency, locale: o.locale, dataRegion: o.dataRegion, nameEn: o.nameEn, timezone: o.timezone, calendar: o.calendar, privacyRegime: privacyRegime(o.country) });
