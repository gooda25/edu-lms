import type { SendResult } from "../providers";

export type Env = Record<string, string | undefined>;
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
// إعدادات غير سرية من إعدادات المنصة (notifications.providerConfig). الأسرار في متغيرات البيئة بس.
export type ProviderConfig = {
  email?: { from?: string };
  sms?: { from?: string; messagingServiceSid?: string };
  whatsapp?: { templateName?: string; languages?: { ar?: string; en?: string } };
};
export type Deps = { env: Env; fetch: FetchLike; config: ProviderConfig };

export const TIMEOUT_MS = 15000;
export const transient = (error: string): SendResult => ({ ok: false, permanent: false, error });
export const permanent = (error: string): SendResult => ({ ok: false, permanent: true, error });

// خطأ شبكة أو مهلة = مؤقت (نعيد المحاولة). الرد بكود 4xx من المزوّد غالبًا دائم، و429 و5xx مؤقتين.
export const httpFailure = (status: number, detail: string): SendResult =>
  status === 429 || status >= 500 ? transient(`http_${status}:${detail}`) : permanent(`http_${status}:${detail}`);
export const netError = (e: unknown) => transient(`network:${e instanceof Error ? e.message : "error"}`);
