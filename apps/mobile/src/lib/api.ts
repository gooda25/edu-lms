// عميل الـAPI للموبايل. من غير أي اعتماد على React Native عشان يتجرّب بالاختبارات: التخزين والشبكة بيتحقنوا.
// التطبيق بيبعت x-client: native فالسيرفر بيرجّع refreshToken في الرد (مفيش كوكيز في الموبايل).
export type TokenStore = { get(): Promise<{ access: string | null; refresh: string | null }>; set(t: { access: string; refresh: string | null }): Promise<void>; clear(): Promise<void> };
export type ClientOpts = { baseUrl: string; tokens: TokenStore; fetchImpl?: typeof fetch; getLocale?: () => string; onAuthLost?: () => void };

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = "error") { super(message); }
}
const isNetwork = (e: unknown) => e instanceof TypeError || (e instanceof Error && e.name === "AbortError");
export const isOffline = (e: unknown) => isNetwork(e) || (e instanceof ApiError && e.status === 0);

export function createClient(o: ClientOpts) {
  const f = o.fetchImpl ?? fetch;
  const locale = () => o.getLocale?.() ?? "ar";
  let refreshing: Promise<boolean> | null = null; // الطلبات المتزامنة بتشارك تجديد واحد

  async function send(path: string, init: { method?: string; body?: unknown; raw?: Blob | ArrayBuffer; token?: string | null; signal?: AbortSignal }) {
    let res: Response;
    try {
      res = await f(o.baseUrl + path, {
        method: init.method ?? (init.body !== undefined || init.raw ? "POST" : "GET"),
        headers: { "content-type": init.raw ? "application/octet-stream" : "application/json", "accept-language": locale(), "x-client": "native", ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
        body: init.raw ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
        signal: init.signal ?? AbortSignal.timeout(20_000),
      });
    } catch (e) { throw isNetwork(e) ? new ApiError(0, locale() === "en" ? "No connection" : "لا يوجد اتصال", "offline") : e; }
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }
  const fail = (res: Response, data: any) => {
    const e = data?.error;
    return new ApiError(res.status, (locale() === "en" ? e?.en : e?.ar) ?? e?.en ?? "error", e?.code ?? "error");
  };

  async function refresh(): Promise<boolean> {
    const { refresh: rt } = await o.tokens.get();
    if (!rt) return false;
    try {
      const { res, data } = await send("/auth/refresh", { body: { refreshToken: rt } });
      if (!res.ok || !data.accessToken) return false;
      await o.tokens.set({ access: data.accessToken, refresh: data.refreshToken ?? rt });
      return true;
    } catch { return false; } // انقطاع شبكة وقت التجديد: ما نطلّعش المستخدم، نسيب الطلب الأصلي يفشل
  }

  async function request<T = any>(path: string, init: { method?: string; body?: unknown; raw?: Blob | ArrayBuffer; auth?: boolean } = {}): Promise<T> {
    const useAuth = init.auth !== false;
    const { access } = useAuth ? await o.tokens.get() : { access: null };
    let { res, data } = await send(path, { ...init, token: access });
    if (res.status === 401 && useAuth && access) {
      refreshing ??= refresh().finally(() => { refreshing = null; });
      if (await refreshing) {
        const again = await o.tokens.get();
        ({ res, data } = await send(path, { ...init, token: again.access }));
      } else {
        // التجديد اترفض فعلًا (مش مجرد شبكة): الجلسة انتهت أو اتلغت
        const { refresh: rt } = await o.tokens.get();
        if (!rt || (await probeRevoked(rt))) { await o.tokens.clear(); o.onAuthLost?.(); }
      }
    }
    if (!res.ok) throw fail(res, data);
    return data as T;
  }
  // لو التجديد فشل نتأكد إنه رفض سيرفر (401) مش انقطاع شبكة قبل ما نمسح الجلسة
  async function probeRevoked(rt: string) {
    try { const { res } = await send("/auth/refresh", { body: { refreshToken: rt } }); return res.status === 401 || res.status === 400; } catch { return false; }
  }

  return {
    request,
    async login(b: { orgId: string; email: string; password: string; totp?: string }) {
      const r = await request<{ accessToken: string; refreshToken?: string; mustChangePassword: boolean }>("/auth/login", { body: b, auth: false });
      await o.tokens.set({ access: r.accessToken, refresh: r.refreshToken ?? null });
      return r;
    },
    async logout() {
      const { refresh: rt } = await o.tokens.get();
      try { await request("/auth/logout", { body: rt ? { refreshToken: rt } : {}, auth: false }); } catch { /* الخروج المحلي يكمل */ }
      await o.tokens.clear();
    },
    hasSession: async () => !!(await o.tokens.get()).refresh,
  };
}
export type Client = ReturnType<typeof createClient>;
