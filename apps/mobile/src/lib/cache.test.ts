import { describe, expect, it } from "vitest";
import { ApiError, isOffline } from "./api";
import { createCache, type KV } from "./cache";

const mem = (): KV & { m: Map<string, string> } => { const m = new Map<string, string>(); return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, remove: async (k) => { m.delete(k); } }; };

describe("كاش القراءة بدون إنترنت", () => {
  it("الشبكة أولًا ويتخزّن، وعند الانقطاع بنعرض آخر نسخة بعلامة قديم", async () => {
    let t = 1000; const kv = mem(); const c = createCache(kv, () => t);
    const ok = await c.load("lessons", async () => ({ n: 1 }), isOffline);
    expect([ok.data, ok.stale]).toEqual([{ n: 1 }, false]);
    t = 5000;
    const off = await c.load("lessons", async () => { throw new ApiError(0, "x", "offline"); }, isOffline);
    expect([off.data, off.stale, off.at]).toEqual([{ n: 1 }, true, 1000]);
  });

  it("خطأ سيرفر حقيقي مايتخباش ورا نسخة قديمة، ومن غير نسخة الانقطاع بيفشل", async () => {
    const c = createCache(mem());
    await c.load("k", async () => 1, isOffline);
    await expect(c.load("k", async () => { throw new ApiError(403, "ممنوع", "forbidden"); }, isOffline)).rejects.toMatchObject({ status: 403 });
    await expect(c.load("never", async () => { throw new ApiError(0, "x", "offline"); }, isOffline)).rejects.toMatchObject({ status: 0 });
  });

  it("كاش تالف أو تخزين ممتلئ مايكسرش، والخروج بيمسح", async () => {
    const kv = mem(); const c = createCache(kv);
    kv.m.set("c:bad", "{not json");
    expect(await c.read("bad")).toBeNull();
    const full: KV = { get: async () => null, set: async () => { throw new Error("quota"); }, remove: async () => undefined };
    expect((await createCache(full).load("k", async () => 7, isOffline)).data).toBe(7);
    await c.write("a", 1); await c.clearAll(["a"]);
    expect(await c.read("a")).toBeNull();
  });
});
