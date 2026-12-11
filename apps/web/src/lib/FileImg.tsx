"use client";
import { useEffect, useState } from "react";
import { api } from "./api";

// ملف محمي (صورة أو فيديو): بنجيب رابط موقّع قصير ونعرضه بحسب نوعه (الـ<img> والـ<video> مابيبعتوش ترويسة Authorization)
export function FileImg({ id, alt, className, locale = "ar" }: { id: string; alt: string; className?: string; locale?: string }) {
  const [f, setF] = useState<{ url: string; mime: string } | null>(null);
  useEffect(() => { let on = true; api(`/files/${id}/link`, { locale }).then((r) => on && setF({ url: r.url, mime: r.mime })).catch(() => on && setF(null)); return () => { on = false; }; }, [id, locale]);
  if (!f) return <span aria-hidden="true" />;
  if (f.mime.startsWith("video/")) return <video src={f.url} controls preload="metadata" className={className} aria-label={alt} style={{ maxWidth: "100%", borderRadius: 8 }} />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={f.url} alt={alt} className={className} loading="lazy" style={{ maxWidth: "100%", borderRadius: 8 }} />;
}
