// رفع ملف على أجزاء 3 ميجا (نفس بروتوكول الويب): الـproxy بيقطع الطلب الطويل. من غير أي اعتماد على RN عشان يتجرّب.
export type Sliceable = { size: number; slice(start: number, end: number): Blob | ArrayBuffer };
type Req = { request<T = any>(path: string, init?: { method?: string; body?: unknown; raw?: Blob | ArrayBuffer }): Promise<T> };

export async function uploadChunked(client: Req, data: Sliceable, meta: { filename: string; purpose: "submission" | "lostfound" | "magazine" | "lesson" | "feedback"; sectionId?: string; schoolId?: string }, onProgress?: (pct: number) => void): Promise<string> {
  const init = await client.request<{ id: string; chunkSize: number; chunks: number }>("/uploads", { body: { filename: meta.filename, size: data.size, purpose: meta.purpose, ...(meta.sectionId ? { sectionId: meta.sectionId } : {}), ...(meta.schoolId ? { schoolId: meta.schoolId } : {}) } });
  try {
    for (let i = 0; i < init.chunks; i++) {
      await client.request(`/uploads/${init.id}/chunks/${i}`, { method: "PUT", raw: data.slice(i * init.chunkSize, Math.min(data.size, (i + 1) * init.chunkSize)) });
      onProgress?.(Math.round(((i + 1) / init.chunks) * 100));
    }
    const done = await client.request<{ result: { fileId: string } }>(`/uploads/${init.id}/complete`, { body: {} });
    return done.result.fileId;
  } catch (e) {
    // رفع فشل في النص: نلغيه عشان مايفضلش مفتوح (فيه حد للرفعات المفتوحة)
    try { await client.request(`/uploads/${init.id}`, { method: "DELETE" }); } catch { /* هيتنضّف تلقائيًا بعد 24 ساعة */ }
    throw e;
  }
}
