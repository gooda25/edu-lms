import { describe, expect, it } from "vitest";
import { ApiError, createClient, isOffline, type TokenStore } from "./api";

function store(init: { access: string | null; refresh: string | null }): TokenStore & { cleared: number } {
  let t = { ...init }; let cleared = 0;
  return { get: async () => t, set: async (n: { access: string; refresh: string | null }) => { t = { access: n.access, refresh: n.refresh }; }, clear: async () => { t = { access: null, refresh: null }; cleared++; }, get cleared() { return cleared; } } as any;
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("عميل الموبايل", () => {
  it("بيبعت x-client native واللغة والتوكن، ويحفظ التوكنين عند الدخول", async () => {
    const seen: Request[] = [];
    const tokens = store({ access: null, refresh: null });
    const c = createClient({ baseUrl: "https://x/api", tokens, getLocale: () => "en", fetchImpl: (async (u: string, i: RequestInit) => { seen.push(new Request(u, i)); return json(200, { accessToken: "A1", refreshToken: "R1", mustChangePassword: false }); }) as any });
    const r = await c.login({ orgId: "ORG", email: "a@b.c", password: "p" });
    expect(r.mustChangePassword).toBe(false);
    expect(seen[0]!.headers.get("x-client")).toBe("native");
    expect(seen[0]!.headers.get("accept-language")).toBe("en");
    expect(seen[0]!.headers.get("authorization")).toBeNull(); // الدخول من غير توكن
    expect(await tokens.get()).toEqual({ access: "A1", refresh: "R1" });
  });

  it("401 بيجدّد مرة واحدة ويعيد الطلب، وطلبين متزامنين بيتشاركوا تجديد واحد", async () => {
    const tokens = store({ access: "old", refresh: "R" });
    let refreshes = 0;
    const f = (async (u: string, i: RequestInit) => {
      if (u.endsWith("/auth/refresh")) { refreshes++; await new Promise((r) => setTimeout(r, 20)); return json(200, { accessToken: "new", refreshToken: "R2" }); }
      const auth = (i.headers as Record<string, string>).authorization;
      return auth === "Bearer new" ? json(200, { ok: path(u) }) : json(401, { error: { code: "unauthorized", ar: "غير مصرح", en: "no" } });
    }) as any;
    const path = (u: string) => u.split("/api")[1];
    const c = createClient({ baseUrl: "https://x/api", tokens, fetchImpl: f });
    const [a, b] = await Promise.all([c.request("/me/summary"), c.request("/courses")]);
    expect([a.ok, b.ok]).toEqual(["/me/summary", "/courses"]);
    expect(refreshes).toBe(1);
    expect((await tokens.get()).refresh).toBe("R2");
  });

  it("التجديد المرفوض بيمسح الجلسة وينبّه، لكن انقطاع الشبكة وقت التجديد مايطلّعش المستخدم", async () => {
    let lost = 0;
    const revoked = store({ access: "old", refresh: "R" });
    const c1 = createClient({ baseUrl: "https://x/api", tokens: revoked, onAuthLost: () => lost++, fetchImpl: (async (u: string) => (u.endsWith("/auth/refresh") ? json(401, {}) : json(401, { error: { code: "unauthorized", ar: "x", en: "x" } }))) as any });
    await expect(c1.request("/courses")).rejects.toBeInstanceOf(ApiError);
    expect([lost, revoked.cleared]).toEqual([1, 1]);

    const flaky = store({ access: "old", refresh: "R" });
    let lost2 = 0;
    const c2 = createClient({ baseUrl: "https://x/api", tokens: flaky, onAuthLost: () => lost2++, fetchImpl: (async (u: string) => { if (u.endsWith("/auth/refresh")) throw new TypeError("network"); return json(401, { error: { code: "unauthorized", ar: "x", en: "x" } }); }) as any });
    await expect(c2.request("/courses")).rejects.toBeInstanceOf(ApiError);
    expect([lost2, flaky.cleared, (await flaky.get()).refresh]).toEqual([0, 0, "R"]);
  });

  it("خطأ الشبكة بيبقى offline بلغة المستخدم، وخطأ السيرفر بيرجّع رسالته", async () => {
    const tokens = store({ access: "a", refresh: "r" });
    const off = createClient({ baseUrl: "https://x/api", tokens, fetchImpl: (async () => { throw new TypeError("fetch failed"); }) as any });
    const e = await off.request("/courses").catch((x) => x);
    expect([isOffline(e), e.status, e.message]).toEqual([true, 0, "لا يوجد اتصال"]);
    const srv = createClient({ baseUrl: "https://x/api", tokens, getLocale: () => "en", fetchImpl: (async () => json(403, { error: { code: "consent_required", ar: "الموافقة مطلوبة", en: "Consent required" } })) as any });
    const e2 = await srv.request("/me/children/1").catch((x) => x);
    expect([isOffline(e2), e2.code, e2.message]).toEqual([false, "consent_required", "Consent required"]);
  });

  it("الخروج بيمسح التوكنات حتى لو الطلب فشل", async () => {
    const tokens = store({ access: "a", refresh: "r" });
    const c = createClient({ baseUrl: "https://x/api", tokens, fetchImpl: (async () => { throw new TypeError("net"); }) as any });
    await c.logout();
    expect(await tokens.get()).toEqual({ access: null, refresh: null });
  });
});
