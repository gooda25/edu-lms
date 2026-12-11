"use client";
import { useCallback, useEffect, useState } from "react";
import { HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { FileImg } from "@/lib/FileImg";
import { usePrefs } from "@/lib/prefs";
import { uploadSchoolFile } from "@/lib/upload";
import { useUserSession } from "@/lib/useUserSession";

type Post = { id: string; title: string; body: string; kind: string; customKind: string | null; tags: string[]; byline: string | null; accent: string | null; emoji: string | null; mediaFileIds: string[]; linkUrl: string | null; status: string; publishedAt: string | null; schoolId: string };
const KINDS: [string, string, string][] = [["news", "خبر", "News"], ["event", "فعالية", "Event"], ["competition", "مسابقة", "Competition"], ["honor", "تكريم", "Honor"], ["other", "أخرى", "Other"]];
const EMPTY = { title: "", body: "", kind: "news", customKind: "", tags: "", byline: "", accent: "", emoji: "", linkUrl: "", status: "draft" };

// مجلة المدرسة: الكل يقرأ المنشور، والمحرر يكتب وينشر، والمسؤول الأعلى يدير المحررين والصفحة العامة
export default function Magazine() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const [posts, setPosts] = useState<Post[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [isSuper, setIsSuper] = useState(false);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [facets, setFacets] = useState<{ tags: { tag: string; count: number }[] }>({ tags: [] });
  const [tag, setTag] = useState("");
  const [f, setF] = useState(EMPTY);
  const [files, setFiles] = useState<File[]>([]);
  const [schools, setSchools] = useState<{ id: string; name: string }[]>([]);
  const [schoolId, setSchoolId] = useState("");
  const [editors, setEditors] = useState<{ id: string; name: string; email: string; magazineEditor: boolean }[]>([]);
  const [pub, setPub] = useState<{ enabled: boolean; orgCode: string; schoolId: string } | null>(null);
  const [showAdmin, setShowAdmin] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const sq = schoolId ? `schoolId=${schoolId}` : "";
  // لون الاختيار الافتراضي من توكن الهوية (مفيش لون ثابت في الكود)
  const [accentToken, setAccentToken] = useState("");
  useEffect(() => { const v = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(); if (/^#[0-9a-fA-F]{6}$/.test(v)) setAccentToken(v); }, []);

  const load = useCallback(async () => {
    if (!ready) return;
    setErr(null);
    try {
      const r = await api(`/magazine?q=${encodeURIComponent(q)}&kind=${kind}&tag=${encodeURIComponent(tag)}`, { locale });
      setPosts(r.items); setCanEdit(r.canEdit); setIsSuper(r.canManageEditors);
      setFacets(await api("/magazine/facets", { locale }));
    } catch (x: any) { setErr(x.message); }
  }, [ready, q, kind, tag, locale]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (ready && isSuper && !me?.schoolId) api("/admin/schools", { locale }).then((r) => { setSchools(r.items); setSchoolId((c) => c || r.items[0]?.id || ""); }).catch(() => undefined); }, [ready, isSuper, me, locale]);
  useEffect(() => { if (ready && isSuper && showAdmin) { api(`/magazine/settings${sq ? "?" + sq : ""}`, { locale }).then(setPub).catch((x) => setErr(x.message)); api("/magazine/editors", { locale }).then((r) => setEditors(r.items)).catch(() => undefined); } }, [ready, isSuper, showAdmin, sq, locale]);
  if (!ready || !me) return null;

  const run = async (fn: () => Promise<void>) => { setErr(null); setOk(null); try { await fn(); await load(); } catch (x: any) { setErr(x.message); } };
  const publish = (e: React.FormEvent, status: "draft" | "published") => { e.preventDefault(); void run(async () => {
    const ids: string[] = []; for (const file of files.slice(0, 12)) ids.push(await uploadSchoolFile(file, "magazine", schoolId || me.schoolId));
    await api("/magazine", { body: { ...f, status, linkUrl: f.linkUrl || null, accent: f.accent || null, emoji: f.emoji || null, byline: f.byline || null, customKind: f.kind === "other" ? f.customKind || null : null, mediaFileIds: ids, schoolId: schoolId || undefined }, locale });
    setF(EMPTY); setFiles([]); setOk(status === "published" ? t("تم النشر", "Published") : t("حُفظت المسودة", "Draft saved"));
  }); };
  const label = (p: Post) => (p.kind === "other" && p.customKind ? p.customKind : KINDS.find((k) => k[0] === p.kind)?.[locale === "en" ? 2 : 1] ?? p.kind);

  return (
    <>
      <TopBar title={t("مجلة المدرسة", "School magazine")} />
      <main className="container">
        <Msg err={err} ok={ok} />
        {canEdit && (
          <form className="card" onSubmit={(e) => publish(e, "published")}>
            <h3>{t("خبر جديد", "New post")} <HelpTip>{t("اكتب خبرًا أو فعالية أو نتيجة مسابقة أو تكريمًا، وأضف صورًا أو فيديو (حتى 12 ملفًا). احفظه مسودة ثم انشره عندما يجهز.", "Write news, an event, a competition result or an honor, with photos or video (up to 12 files). Save as a draft and publish when ready.")}</HelpTip></h3>
            <div className="grid2">
              <div><label htmlFor="mt">{t("العنوان", "Title")}</label><input id="mt" required minLength={2} maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
              <div><label htmlFor="mk">{t("النوع", "Type")}</label><select id="mk" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{KINDS.map(([k, ar, en]) => <option key={k} value={k}>{t(ar, en)}</option>)}</select></div>
              {f.kind === "other" && <div><label htmlFor="mck">{t("اسم النوع", "Type name")}</label><input id="mck" maxLength={40} value={f.customKind} onChange={(e) => setF({ ...f, customKind: e.target.value })} /></div>}
              <div><label htmlFor="mb">{t("الكاتب (اختياري)", "Author (optional)")}</label><input id="mb" maxLength={80} value={f.byline} onChange={(e) => setF({ ...f, byline: e.target.value })} /></div>
              <div><label htmlFor="mtg">{t("المواضيع (مفصولة بفاصلة)", "Topics (comma separated)")}</label><input id="mtg" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} /></div>
              <div><label htmlFor="mem">{t("رمز تعبيري", "Emoji")}</label><input id="mem" maxLength={8} value={f.emoji} onChange={(e) => setF({ ...f, emoji: e.target.value })} /></div>
              <div><label htmlFor="mac">{t("لون الخبر", "Accent color")}</label><input id="mac" type="color" value={f.accent || accentToken || undefined} onChange={(e) => setF({ ...f, accent: e.target.value })} /></div>
              <div><label htmlFor="mli">{t("رابط خارجي (اختياري)", "External link (optional)")}</label><input id="mli" type="url" dir="ltr" value={f.linkUrl} onChange={(e) => setF({ ...f, linkUrl: e.target.value })} /></div>
            </div>
            <label htmlFor="mbd">{t("النص", "Text")}</label><textarea id="mbd" rows={4} maxLength={20000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
            <label htmlFor="mfi">{t("صور وفيديو", "Photos and video")}</label><input id="mfi" type="file" accept="image/png,image/jpeg,video/mp4,video/webm" multiple onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, 12))} />
            <p><button className="primary">{t("نشر", "Publish")}</button> <button type="button" onClick={(e) => publish(e as any, "draft")}>{t("حفظ كمسودة", "Save draft")}</button></p>
          </form>)}

        <div className="card">
          <div className="row">
            <div><label htmlFor="mq">{t("بحث", "Search")}</label><input id="mq" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <div><label htmlFor="mfk">{t("النوع", "Type")}</label><select id="mfk" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">{t("الكل", "All")}</option>{KINDS.map(([k, ar, en]) => <option key={k} value={k}>{t(ar, en)}</option>)}</select></div>
            <div><label htmlFor="mft">{t("الموضوع", "Topic")}</label><select id="mft" value={tag} onChange={(e) => setTag(e.target.value)}><option value="">{t("الكل", "All")}</option>{facets.tags.map((x) => <option key={x.tag} value={x.tag}>{x.tag} ({x.count})</option>)}</select></div>
          </div>
        </div>

        {posts.length === 0 && <div className="card">{t("لا توجد منشورات", "No posts")}</div>}
        {posts.map((p) => (
          <article className="card" key={p.id} aria-label={p.title} style={p.accent ? { borderInlineStart: `6px solid ${p.accent}` } : undefined}>
            <div className="row"><h3 style={{ margin: 0 }}>{p.emoji} {p.title}</h3><span className="spacer" /><b>{label(p)}</b>{p.status === "draft" && <b>{t("(مسودة)", "(draft)")}</b>}</div>
            <small>{[p.byline, p.publishedAt && new Date(p.publishedAt).toLocaleDateString(locale === "en" ? "en" : "ar-EG")].filter(Boolean).join(" | ")}</small>
            <p style={{ whiteSpace: "pre-wrap" }}>{p.body}</p>
            <div className="row">{p.mediaFileIds.map((id) => <FileImg key={id} id={id} alt={p.title} locale={locale} />)}</div>
            {p.linkUrl && <p><a href={p.linkUrl} target="_blank" rel="noopener noreferrer">{t("رابط", "Link")}</a></p>}
            {p.tags.length > 0 && <p>{p.tags.map((x) => `#${x}`).join(" ")}</p>}
            {canEdit && <div className="row">
              {p.status === "draft" ? <button className="primary" onClick={() => run(async () => { await api(`/magazine/${p.id}`, { method: "PUT", body: { status: "published" }, locale }); })}>{t("نشر", "Publish")}</button> : <button onClick={() => run(async () => { await api(`/magazine/${p.id}`, { method: "PUT", body: { status: "draft" }, locale }); })}>{t("إخفاء", "Unpublish")}</button>}
              <button className="danger" aria-label={t(`حذف ${p.title}`, `Delete ${p.title}`)} onClick={() => confirm(t("حذف المنشور؟", "Delete the post?")) && run(async () => { await api(`/magazine/${p.id}`, { method: "DELETE", locale }); })}>{t("حذف", "Delete")}</button>
            </div>}
          </article>))}

        {isSuper && (<>
          <p><button onClick={() => setShowAdmin(!showAdmin)} aria-expanded={showAdmin}>{t("إعدادات المجلة", "Magazine settings")}</button></p>
          {showAdmin && (<>
            {schools.length > 1 && <p><label htmlFor="ms">{t("الفرع", "Branch")}</label> <select id="ms" value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>{schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></p>}
            {pub && <section className="card" aria-labelledby="mg-pub">
              <h3 id="mg-pub">{t("الصفحة العامة", "Public page")}</h3>
              <label style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}><input type="checkbox" style={{ width: "auto" }} checked={pub.enabled} onChange={(e) => run(async () => { setPub(await api(`/magazine/settings${sq ? "?" + sq : ""}`, { method: "PUT", body: { enabled: e.target.checked }, locale }).then((r) => ({ ...pub, enabled: r.enabled }))); })} />{t("تفعيل الصفحة العامة للمجلة", "Enable the public magazine page")}</label>
              {pub.enabled && <p><bdi dir="ltr">{typeof window !== "undefined" ? `${window.location.origin}/magazine/${pub.orgCode}/${pub.schoolId}` : ""}</bdi></p>}
            </section>}
            <section className="card" aria-labelledby="mg-ed">
              <h3 id="mg-ed">{t("المحررون", "Editors")}</h3>
              {editors.map((u) => <label key={u.id} style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}><input type="checkbox" style={{ width: "auto" }} checked={u.magazineEditor} onChange={(e) => run(async () => { await api(`/magazine/editors/${u.id}`, { method: "PUT", body: { editor: e.target.checked }, locale }); setEditors(editors.map((x) => (x.id === u.id ? { ...x, magazineEditor: e.target.checked } : x))); })} />{u.name} <small>{u.email}</small></label>)}
            </section>
          </>)}
        </>)}
      </main>
    </>
  );
}
