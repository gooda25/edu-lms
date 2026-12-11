"use client";
import { useCallback, useEffect, useState } from "react";
import { HelpTip } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { uploadChunked } from "@/lib/upload";
import { type Ctx, FileView } from "./shared";

type Lesson = { id: string; title: string; kind: string; body: string | null; url: string | null; fileId: string | null; published: boolean; completed?: boolean };
type Mod = { id: string; title: string; published: boolean; lessons: Lesson[] };

export default function Content({ c }: { c: Ctx }) {
  const { t } = usePrefs();
  const [mods, setMods] = useState<Mod[]>([]);
  const [progress, setProgress] = useState<{ total: number; completed: number } | null>(null);
  const [title, setTitle] = useState("");
  const [nl, setNl] = useState({ moduleId: "", title: "", kind: "text", body: "", url: "", objectiveId: "" });
  const [objs, setObjs] = useState<{ id: string; code: string; title: string }[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [pct, setPct] = useState(0);
  useEffect(() => { if (c.role === "editor") api(`/courses/${c.sectionId}/objectives`, { locale: c.locale }).then((r) => setObjs(r.items)).catch(() => undefined); }, [c.role, c.sectionId, c.locale]);
  const editor = c.role === "editor";

  const load = useCallback(async () => {
    try { const r = await api(`/courses/${c.sectionId}`, { locale: c.locale }); setMods(r.modules); setProgress(r.progress ?? null); } catch (x: any) { c.setErr(x.message); }
  }, [c]);
  useEffect(() => { void load(); }, [load]);
  const run = async (fn: () => Promise<void>) => { c.setErr(null); c.setOk(null); try { await fn(); await load(); } catch (x: any) { c.setErr(x.message); } };

  async function addLesson(e: React.FormEvent) {
    e.preventDefault();
    await run(async () => {
      let fileId: string | undefined;
      if ((nl.kind === "file" || nl.kind === "video") && file) fileId = await uploadChunked(file, c.sectionId, "lesson", setPct);
      await api(`/courses/modules/${nl.moduleId}/lessons`, { body: { title: nl.title, kind: nl.kind, body: nl.kind === "text" ? nl.body : undefined, url: nl.kind === "link" ? nl.url : undefined, fileId, objectiveId: nl.objectiveId || null, publish: true }, locale: c.locale });
      setNl({ ...nl, title: "", body: "", url: "" }); setFile(null); setPct(0);
    });
  }

  return (
    <>
      {progress && <div className="card">{t(`أكملت ${progress.completed} من ${progress.total} درسًا`, `Completed ${progress.completed} of ${progress.total} lessons`)}</div>}
      {editor && (
        <>
          <form className="card row" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api(`/courses/${c.sectionId}/modules`, { body: { title, publish: true }, locale: c.locale }); setTitle(""); }); }}>
            <input aria-label={t("عنوان الوحدة", "Module title")} placeholder={t("وحدة جديدة", "New module")} required value={title} onChange={(e) => setTitle(e.target.value)} style={{ flex: 1 }} />
            <button className="primary">{t("إضافة وحدة", "Add module")}</button>
          </form>
          {mods.length > 0 && (
            <form className="card" onSubmit={addLesson}>
              <h3>{t("درس جديد", "New lesson")} <HelpTip>{t("يُنشر الدرس فور إضافته. الملفات الكبيرة والفيديو تُرفع على أجزاء وتُفحص قبل القبول.", "The lesson is published immediately. Large files and videos upload in chunks and are verified before acceptance.")}</HelpTip></h3>
              <div className="grid2">
                <div><label htmlFor="lm">{t("الوحدة", "Module")}</label><select id="lm" required value={nl.moduleId} onChange={(e) => setNl({ ...nl, moduleId: e.target.value })}><option value="">{t("اختر", "Choose")}</option>{mods.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select></div>
                <div><label htmlFor="lt">{t("العنوان", "Title")}</label><input id="lt" required value={nl.title} onChange={(e) => setNl({ ...nl, title: e.target.value })} /></div>
                <div><label htmlFor="lk">{t("النوع", "Type")}</label><select id="lk" value={nl.kind} onChange={(e) => setNl({ ...nl, kind: e.target.value })}><option value="text">{t("نص", "Text")}</option><option value="link">{t("رابط", "Link")}</option><option value="file">{t("ملف", "File")}</option><option value="video">{t("فيديو", "Video")}</option></select></div>
                {objs.length > 0 && <div><label htmlFor="lo">{t("هدف التعلّم", "Learning objective")}</label><select id="lo" value={nl.objectiveId} onChange={(e) => setNl({ ...nl, objectiveId: e.target.value })}><option value="">{t("بدون", "None")}</option>{objs.map((o) => <option key={o.id} value={o.id}>{o.code} {o.title}</option>)}</select></div>}
              </div>
              {nl.kind === "text" && <><label htmlFor="lb">{t("النص", "Text")}</label><textarea id="lb" rows={4} required value={nl.body} onChange={(e) => setNl({ ...nl, body: e.target.value })} /></>}
              {nl.kind === "link" && <><label htmlFor="lu">{t("الرابط", "URL")}</label><input id="lu" dir="ltr" type="url" required value={nl.url} onChange={(e) => setNl({ ...nl, url: e.target.value })} /></>}
              {(nl.kind === "file" || nl.kind === "video") && <><label htmlFor="lf">{t("الملف", "File")}</label><input id="lf" type="file" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} />{pct > 0 && <div>{pct}%</div>}</>}
              <p><button className="primary" disabled={!nl.moduleId}>{t("إضافة", "Add")}</button></p>
            </form>
          )}
        </>
      )}
      {mods.length === 0 && <div className="card">{t("لا يوجد محتوى بعد", "No content yet")}</div>}
      {mods.map((m) => (
        <div className="card" key={m.id}>
          <div className="row"><h3 style={{ margin: 0 }}>{m.title}</h3>{!m.published && <b>{t("(مسودة)", "(draft)")}</b>}
            {editor && <><span className="spacer" /><button onClick={() => run(async () => { await api(`/courses/modules/${m.id}`, { method: "PATCH", body: { publish: !m.published }, locale: c.locale }); })}>{m.published ? t("إخفاء", "Unpublish") : t("نشر", "Publish")}</button>
              <button className="danger" onClick={() => confirm(t("حذف الوحدة ودروسها؟", "Delete the module and its lessons?")) && run(async () => { await api(`/courses/modules/${m.id}`, { method: "DELETE", locale: c.locale }); })}>{t("حذف", "Delete")}</button></>}</div>
          {m.lessons.map((l) => (
            <div key={l.id} style={{ padding: "10px 0", borderTop: "1px solid var(--border)" }}>
              <div className="row"><strong>{l.title}</strong>{!l.published && <b>{t("(مسودة)", "(draft)")}</b>}<span className="spacer" />
                {c.role === "student" && <label style={{ margin: 0, display: "inline-flex", gap: 6, alignItems: "center" }}><input type="checkbox" style={{ width: "auto" }} checked={!!l.completed} onChange={(e) => run(async () => { await api(`/courses/lessons/${l.id}/complete`, { body: { done: e.target.checked }, locale: c.locale }); })} />{t("أكملته", "Done")}</label>}
                {editor && !l.published && <button onClick={() => run(async () => { await api(`/courses/lessons/${l.id}`, { method: "PATCH", body: { publish: true }, locale: c.locale }); })}>{t("نشر", "Publish")}</button>}
                {editor && <button className="danger" onClick={() => run(async () => { await api(`/courses/lessons/${l.id}`, { method: "DELETE", locale: c.locale }); })}>{t("حذف", "Delete")}</button>}</div>
              {l.kind === "text" && <p style={{ whiteSpace: "pre-wrap" }}>{l.body}</p>}
              {l.kind === "link" && l.url && <a href={l.url} target="_blank" rel="noopener noreferrer">{l.url}</a>}
              {(l.kind === "file" || l.kind === "video") && l.fileId && <FileView fileId={l.fileId} kind={l.kind} locale={c.locale} />}
            </div>
          ))}
        </div>
      ))}
    </>
  );
}
