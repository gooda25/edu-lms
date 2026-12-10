import { getSession } from "./session";

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = "error") { super(message); }
}

// الخطأ الموحد { error: { code, ar, en } }: بنعرض لغة المستخدم
function toError(res: Response, data: any, locale: string) {
  const e = data?.error;
  return new ApiError(res.status, (locale === "en" ? e?.en : e?.ar) ?? e?.en ?? "error", e?.code ?? "error");
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; locale?: string; token?: string; headers?: Record<string, string> } = {}): Promise<T> {
  const s = getSession();
  const token = opts.token ?? (s?.kind === "user" ? s.token : undefined);
  const res = await fetch("/api" + path, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: {
      "content-type": "application/json",
      "accept-language": opts.locale ?? "ar",
      "x-requested-with": "lms", // حماية CSRF للطلبات اللي بتعتمد على الكوكي
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(opts.headers ?? {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw toError(res, data, opts.locale ?? "ar");
  return data as T;
}

// رفع ملف خام (استيراد). المحتوى بيتفحص في السيرفر مش من الـmimetype.
export async function apiUpload<T = any>(path: string, file: File, locale = "ar"): Promise<T> {
  const s = getSession();
  const res = await fetch("/api" + path, {
    method: "POST",
    headers: {
      "content-type": "application/octet-stream", "x-filename": encodeURIComponent(file.name), "accept-language": locale, "x-requested-with": "lms",
      ...(s?.kind === "user" ? { authorization: `Bearer ${s.token}` } : {}),
    },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  // فشل التحقق من ملف الاستيراد بيرجع 400 ومعاه قايمة الأخطاء برقم الصف، فبنرجّعه للشاشة
  if (!res.ok && !(data?.error?.code === "import_validation_failed")) throw toError(res, data, locale);
  return { ...data, _status: res.status } as T;
}

// تنزيل ملف محمي (التوكن في الترويسة) كـBlob
export async function apiDownload(path: string, filename: string, locale = "ar") {
  const s = getSession();
  const res = await fetch("/api" + path, { headers: { "accept-language": locale, "x-requested-with": "lms", ...(s?.kind === "user" ? { authorization: `Bearer ${s.token}` } : {}) } });
  if (!res.ok) throw new ApiError(res.status, locale === "en" ? "Download failed" : "تعذّر التنزيل");
  saveBlob(await res.blob(), filename);
}
export function saveBlob(blob: Blob, filename: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// حماية CSV من حقن الصيغ (= + - @)
export const csvSafe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
export function toCsv(rows: string[][]): string {
  const esc = (v: string) => (/[",\n\r;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return "\uFEFF" + rows.map((r) => r.map((c) => esc(csvSafe(c))).join(",")).join("\r\n");
}
