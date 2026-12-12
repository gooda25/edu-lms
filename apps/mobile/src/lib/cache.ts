// كاش للقراءة بدون إنترنت (L9): بنحاول الشبكة الأول، ولو انقطعت بنعرض آخر نسخة محفوظة مع علامة «قديم».
// بنخزّن القراءات بس (دروس نصية ودرجات ومواعيد)، مفيش كتابة أوفلاين لأنها محتاجة حل تعارضات.
export type KV = { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<void>; remove(k: string): Promise<void> };
export type Cached<T> = { data: T; at: number; stale: boolean };

export function createCache(kv: KV, now: () => number = Date.now, prefix = "c:") {
  return {
    async read<T>(key: string): Promise<{ data: T; at: number } | null> {
      try { const raw = await kv.get(prefix + key); return raw ? (JSON.parse(raw) as { data: T; at: number }) : null; } catch { return null; }
    },
    async write<T>(key: string, data: T) { try { await kv.set(prefix + key, JSON.stringify({ data, at: now() })); } catch { /* مساحة ممتلئة: نكمل من غير كاش */ } },
    /** الشبكة أولًا، والكاش عند الانقطاع فقط (خطأ سيرفر حقيقي مايتخباش ورا نسخة قديمة). */
    async load<T>(key: string, fetcher: () => Promise<T>, isOffline: (e: unknown) => boolean): Promise<Cached<T>> {
      try { const data = await fetcher(); await this.write(key, data); return { data, at: now(), stale: false }; }
      catch (e) {
        if (!isOffline(e)) throw e;
        const hit = await this.read<T>(key);
        if (!hit) throw e;
        return { data: hit.data, at: hit.at, stale: true };
      }
    },
    /** مسح كاش مستخدم عند الخروج (جهاز مشترك) */
    async clearAll(keys: string[]) { for (const k of keys) await kv.remove(prefix + k); },
  };
}
export type Cache = ReturnType<typeof createCache>;
