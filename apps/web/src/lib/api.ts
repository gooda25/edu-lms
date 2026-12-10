import { getSession } from "./session";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; locale?: string; token?: string } = {}): Promise<T> {
  const s = getSession();
  const token = opts.token ?? (s?.kind === "user" ? s.token : undefined);
  const res = await fetch("/api" + path, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: {
      "content-type": "application/json",
      "accept-language": opts.locale ?? "ar",
      "x-requested-with": "lms", // حماية CSRF للطلبات اللي بتعتمد على الكوكي
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? "error");
  return data as T;
}
