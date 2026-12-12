import { describe, expect, it } from "vitest";
import { uploadChunked } from "./upload";

const blobOf = (n: number) => new Blob([new Uint8Array(n)]);
describe("رفع على أجزاء من الموبايل", () => {
  it("بيبدأ ثم يرفع الأجزاء بترتيبها بالحجم الصح ثم يكمّل ويرجّع fileId", async () => {
    const calls: { path: string; method?: string; size?: number; body?: any }[] = [];
    const client = { async request(path: string, init: any = {}) {
      calls.push({ path, method: init.method, size: init.raw?.size, body: init.body });
      if (path === "/uploads") return { id: "u1", chunkSize: 4, chunks: 3 };
      if (path.endsWith("/complete")) return { result: { fileId: "F1" } };
      return { ok: true };
    } };
    const pct: number[] = [];
    const id = await uploadChunked(client as any, blobOf(10), { filename: "a.png", purpose: "submission", sectionId: "S" }, (p) => pct.push(p));
    expect(id).toBe("F1");
    expect(calls[0]!.body).toEqual({ filename: "a.png", size: 10, purpose: "submission", sectionId: "S" });
    expect(calls.filter((c) => c.method === "PUT").map((c) => c.size)).toEqual([4, 4, 2]);
    expect(pct).toEqual([33, 67, 100]);
  });

  it("فشل جزء بيلغي الرفع المفتوح ويرمي الخطأ الأصلي", async () => {
    const seen: string[] = [];
    const client = { async request(path: string, init: any = {}) {
      seen.push(`${init.method ?? "POST"} ${path}`);
      if (path === "/uploads") return { id: "u2", chunkSize: 4, chunks: 2 };
      if (path.endsWith("/chunks/1")) throw new Error("net");
      return { ok: true };
    } };
    await expect(uploadChunked(client as any, blobOf(8), { filename: "a.png", purpose: "lostfound", schoolId: "SC" })).rejects.toThrow("net");
    expect(seen.at(-1)).toBe("DELETE /uploads/u2");
  });
});
