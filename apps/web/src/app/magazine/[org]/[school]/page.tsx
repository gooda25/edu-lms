"use client";
import { use, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";

type Post = { id: string; title: string; body: string; kind: string; customKind: string | null; tags: string[]; byline: string | null; accent: string | null; emoji: string | null; media: { url: string; kind: "image" | "video" }[]; linkUrl: string | null; publishedAt: string | null };
const KINDS: Record<string, [string, string]> = { news: ["خبر", "News"], event: ["فعالية", "Event"], competition: ["مسابقة", "Competition"], honor: ["تكريم", "Honor"], other: ["أخرى", "Other"] };

// صفحة المجلة العامة: من غير دخول. بتظهر لو المدرسة فعّلتها بس، وفيها المنشور فقط.
export default function PublicMagazine({ params }: { params: Promise<{ org: string; school: string }> }) {
  const { org, school } = use(params);
  const { t, locale } = usePrefs();
  const [data, setData] = useState<{ school: { name: string }; posts: Post[] } | null>(null);
  const [missing, setMissing] = useState(false);
  const [q, setQ] = useState("");
  useEffect(() => { api(`/magazine/public/${encodeURIComponent(org)}/${encodeURIComponent(school)}?q=${encodeURIComponent(q)}`, { locale }).then(setData).catch(() => setMissing(true)); }, [org, school, q, locale]);
  if (missing) return <main className="container"><div className="card"><h1>{t("المجلة غير متاحة", "Magazine not available")}</h1></div></main>;
  if (!data) return null;
  return (
    <main className="container">
      <h1>{t("مجلة", "Magazine")} {data.school.name}</h1>
      <p><label htmlFor="pmq">{t("بحث", "Search")}</label> <input id="pmq" value={q} onChange={(e) => setQ(e.target.value)} /></p>
      {data.posts.length === 0 && <div className="card">{t("لا توجد منشورات", "No posts")}</div>}
      {data.posts.map((p) => (
        <article className="card" key={p.id} aria-label={p.title} style={p.accent ? { borderInlineStart: `6px solid ${p.accent}` } : undefined}>
          <div className="row"><h2 style={{ margin: 0, fontSize: "1.2rem" }}>{p.emoji} {p.title}</h2><span className="spacer" /><b>{p.kind === "other" && p.customKind ? p.customKind : t(...(KINDS[p.kind] ?? KINDS.other!))}</b></div>
          <small>{[p.byline, p.publishedAt && new Date(p.publishedAt).toLocaleDateString(locale === "en" ? "en" : "ar-EG")].filter(Boolean).join(" | ")}</small>
          <p style={{ whiteSpace: "pre-wrap" }}>{p.body}</p>
          <div className="row">{p.media.map((m, i) => m.kind === "video"
            ? <video key={i} src={m.url} controls preload="metadata" aria-label={p.title} style={{ maxWidth: "100%", borderRadius: 8 }} />
            // eslint-disable-next-line @next/next/no-img-element
            : <img key={i} src={m.url} alt={p.title} loading="lazy" style={{ maxWidth: "100%", borderRadius: 8 }} />)}</div>
          {p.linkUrl && <p><a href={p.linkUrl} target="_blank" rel="noopener noreferrer">{t("رابط", "Link")}</a></p>}
          {p.tags.length > 0 && <p>{p.tags.map((x) => `#${x}`).join(" ")}</p>}
        </article>))}
    </main>
  );
}
