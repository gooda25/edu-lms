"use client";
import { useCallback, useEffect, useState } from "react";
import { HelpTip } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { type Ctx, fmt } from "./shared";

type S = { id: string; title: string; startsAt: string; endsAt: string; status: string; recordingUrl: string | null; joinUrl?: string; joined?: number };

// الحصص المباشرة: المعلم يلصق رابط الاجتماع، والطالب يدخل من هنا فيتسجّل حضوره.
export default function Live({ c }: { c: Ctx }) {
  const { t } = usePrefs();
  const [list, setList] = useState<S[]>([]);
  const [f, setF] = useState({ title: "", startsAt: "", endsAt: "", joinUrl: "" });
  const editor = c.role === "editor";
  const load = useCallback(async () => { try { setList((await api(`/courses/${c.sectionId}/live`, { locale: c.locale })).items); } catch (x: any) { c.setErr(x.message); } }, [c]);
  useEffect(() => { void load(); }, [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault(); c.setErr(null);
    try { await api(`/courses/${c.sectionId}/live`, { body: { title: f.title, startsAt: new Date(f.startsAt).toISOString(), endsAt: new Date(f.endsAt).toISOString(), joinUrl: f.joinUrl }, locale: c.locale }); setF({ title: "", startsAt: "", endsAt: "", joinUrl: "" }); c.setOk(t("جُدولت الحصة", "Session scheduled")); await load(); } catch (x: any) { c.setErr(x.message); }
  };
  const join = async (s: S) => { c.setErr(null); try { const r = await api(`/courses/live/${s.id}/join`, { method: "POST", body: {}, locale: c.locale }); window.open(r.joinUrl, "_blank", "noopener"); } catch (x: any) { c.setErr(x.message); } };
  const end = async (s: S) => {
    if (!confirm(t("إنهاء الحصة وتثبيت الحضور؟", "End the session and lock attendance?"))) return;
    try { const r = await api(`/courses/live/${s.id}/finalize`, { body: {}, locale: c.locale }); c.setOk(t(`تم تثبيت الحضور: ${r.present} من ${r.total}`, `Attendance locked: ${r.present} of ${r.total}`)); await load(); } catch (x: any) { c.setErr(x.message); }
  };

  return (
    <>
      {editor && (
        <form className="card" onSubmit={create}>
          <h3>{t("حصة مباشرة جديدة", "New live session")} <HelpTip>{t("الصق رابط اجتماع من Zoom أو Meet أو Teams. يدخل الطلاب من هذه الصفحة فيُسجَّل حضورهم، وعند إنهاء الحصة يُثبَّت الحضور ويُرسل لنظام SMS إن كان مربوطًا.", "Paste a meeting link from Zoom, Meet or Teams. Students join from this page so attendance is recorded, and ending the session locks it and sends it to SMS if linked.")}</HelpTip></h3>
          <div className="grid2">
            <div><label htmlFor="lt">{t("العنوان", "Title")}</label><input id="lt" required minLength={2} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
            <div><label htmlFor="lu">{t("رابط الاجتماع", "Meeting link")}</label><input id="lu" type="url" required dir="ltr" value={f.joinUrl} onChange={(e) => setF({ ...f, joinUrl: e.target.value })} /></div>
            <div><label htmlFor="ls">{t("البداية", "Starts")}</label><input id="ls" type="datetime-local" required value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></div>
            <div><label htmlFor="le">{t("النهاية", "Ends")}</label><input id="le" type="datetime-local" required value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} /></div>
          </div>
          <p><button className="primary">{t("جدولة", "Schedule")}</button></p>
        </form>)}
      {list.length === 0 && <div className="card">{t("لا توجد حصص مباشرة", "No live sessions")}</div>}
      {list.map((s) => (
        <div className="card" key={s.id}>
          <div className="row"><h3 style={{ margin: 0 }}>{s.title}</h3><span className="spacer" />
            <span>{fmt(s.startsAt, c.locale)}</span>
            {s.status === "ended" && <b>{t("انتهت", "Ended")}</b>}
            {c.role === "student" && s.status === "scheduled" && <button className="primary" onClick={() => join(s)}>{t("دخول الحصة", "Join")}</button>}
            {editor && s.status === "scheduled" && <button onClick={() => end(s)}>{t("إنهاء وتثبيت الحضور", "End and lock attendance")}</button>}</div>
          {editor && <small>{t(`دخل ${s.joined ?? 0} طالب`, `${s.joined ?? 0} joined`)}</small>}
          {s.recordingUrl && <p><a href={s.recordingUrl} target="_blank" rel="noopener noreferrer">{t("التسجيل", "Recording")}</a></p>}
        </div>))}
    </>
  );
}
