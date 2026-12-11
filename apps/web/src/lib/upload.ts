import { getSession } from "./session";

// رفع على أجزاء (3 ميجا): الـproxy بيقطع الطلب الطويل. بيرجّع fileId بعد التجميع والفحص في السيرفر.
export async function uploadChunked(file: File, sectionId: string, purpose: "lesson" | "submission" | "feedback", onProgress?: (pct: number) => void): Promise<string> {
  return uploadAny(file, { purpose, sectionId }, onProgress);
}
// رفع على مستوى المدرسة (صور المفقودات وملفات المجلة)
export async function uploadSchoolFile(file: File, purpose: "lostfound" | "magazine", schoolId: string | null, onProgress?: (pct: number) => void): Promise<string> {
  return uploadAny(file, { purpose, ...(schoolId ? { schoolId } : {}) }, onProgress);
}
async function uploadAny(file: File, target: { purpose: string; sectionId?: string; schoolId?: string }, onProgress?: (pct: number) => void): Promise<string> {
  const s = getSession();
  const token = s?.kind === "user" ? s.token : "";
  const h = { authorization: `Bearer ${token}`, "x-requested-with": "lms" };
  const init = await fetch("/api/uploads", { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify({ filename: file.name, size: file.size, ...target }) });
  const ij = await init.json();
  if (!init.ok) throw new Error(ij.error?.ar ?? "تعذّر بدء الرفع");
  for (let i = 0; i < ij.chunks; i++) {
    const part = file.slice(i * ij.chunkSize, (i + 1) * ij.chunkSize);
    const r = await fetch(`/api/uploads/${ij.id}/chunks/${i}`, { method: "PUT", headers: { ...h, "content-type": "application/octet-stream" }, body: part });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error?.ar ?? "فشل رفع جزء من الملف");
    onProgress?.(Math.round(((i + 1) / ij.chunks) * 100));
  }
  const done = await fetch(`/api/uploads/${ij.id}/complete`, { method: "POST", headers: { ...h, "content-type": "application/json" }, body: "{}" });
  const dj = await done.json();
  if (!done.ok) throw new Error(dj.error?.ar ?? "فشل إكمال الرفع");
  return dj.result.fileId as string;
}
