"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { type Ctx, fmt } from "./shared";

type Ann = { fromParent?: boolean; id: string; title: string; body: string; pinned: boolean; createdAt: string };
type Thread = { id: string; subject: string; unread: boolean; lastAt: string; sectionId: string; participants: { id: string; name: string }[]; last: { preview: string } | null };

export function Announcements({ c }: { c: Ctx }) {
  const { t } = usePrefs();
  const [items, setItems] = useState<Ann[]>([]);
  const [f, setF] = useState({ title: "", body: "", pinned: false });
  const load = useCallback(async () => { try { setItems((await api(`/courses/${c.sectionId}/announcements`, { locale: c.locale })).items); } catch (x: any) { c.setErr(x.message); } }, [c]);
  useEffect(() => { void load(); }, [load]);
  return (
    <>
      {c.role === "editor" && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); c.setErr(null); void api(`/courses/${c.sectionId}/announcements`, { body: f, locale: c.locale }).then(() => { setF({ title: "", body: "", pinned: false }); c.setOk(t("تم نشر الإعلان", "Announcement posted")); return load(); }).catch((x) => c.setErr(x.message)); }}>
          <h3>{t("إعلان جديد", "New announcement")}</h3>
          <label htmlFor="at">{t("العنوان", "Title")}</label><input id="at" required minLength={2} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          <label htmlFor="ab">{t("النص", "Text")}</label><textarea id="ab" rows={3} required value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
          <label><input type="checkbox" style={{ width: "auto" }} checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} /> {t("تثبيت في الأعلى", "Pin to top")}</label>
          <p><button className="primary">{t("نشر", "Post")}</button></p>
        </form>)}
      {items.length === 0 && <div className="card">{t("لا توجد إعلانات", "No announcements")}</div>}
      {items.map((a) => (
        <div className="card" key={a.id}>
          <div className="row"><h3 style={{ margin: 0 }}>{a.pinned ? "📌 " : ""}{a.title}{a.fromParent ? ` (${t("للمقرر كله", "whole course")})` : ""}</h3><span className="spacer" /><small>{fmt(a.createdAt, c.locale)}</small>
            {c.role === "editor" && !a.fromParent && <button onClick={() => confirm(t("حذف الإعلان؟", "Delete the announcement?")) && api(`/courses/announcements/${a.id}`, { method: "DELETE", locale: c.locale }).then(load).catch((x) => c.setErr(x.message))}>{t("حذف", "Delete")}</button>}</div>
          <p style={{ whiteSpace: "pre-wrap" }}>{a.body}</p>
        </div>))}
    </>
  );
}

const DAYS_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"], DAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function OfficeHours({ c }: { c: Ctx }) {
  const { t } = usePrefs();
  const [items, setItems] = useState<{ id: string; staff: string; staffId: string; weekday: number; startTime: string; endTime: string; location: string | null }[]>([]);
  const [f, setF] = useState({ weekday: "0", startTime: "10:00", endTime: "11:00", location: "" });
  const load = useCallback(async () => { try { setItems((await api(`/courses/${c.sectionId}/office-hours`, { locale: c.locale })).items); } catch (x: any) { c.setErr(x.message); } }, [c]);
  useEffect(() => { void load(); }, [load]);
  const staff = c.role === "editor" || c.role === "grader";
  const day = (n: number) => (c.locale === "en" ? DAYS_EN : DAYS_AR)[n];
  return (
    <div className="card">
      <h3>{t("الساعات المكتبية", "Office hours")}</h3>
      {items.length === 0 ? <p>{t("لا توجد ساعات مكتبية", "No office hours")}</p> : <ul>{items.map((o) => <li key={o.id}>{o.staff}: {day(o.weekday)} {o.startTime} - {o.endTime}{o.location ? ` (${o.location})` : ""} {staff && <button onClick={() => api(`/courses/office-hours/${o.id}`, { method: "DELETE", locale: c.locale }).then(load).catch((x) => c.setErr(x.message))}>{t("حذف", "Delete")}</button>}</li>)}</ul>}
      {staff && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); c.setErr(null); void api(`/courses/${c.sectionId}/office-hours`, { body: { weekday: Number(f.weekday), startTime: f.startTime, endTime: f.endTime, location: f.location || undefined }, locale: c.locale }).then(() => { setF({ ...f, location: "" }); return load(); }).catch((x) => c.setErr(x.message)); }}>
          <select aria-label={t("اليوم", "Day")} value={f.weekday} onChange={(e) => setF({ ...f, weekday: e.target.value })}>{[0, 1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{day(n)}</option>)}</select>
          <input aria-label={t("من", "From")} type="time" value={f.startTime} onChange={(e) => setF({ ...f, startTime: e.target.value })} />
          <input aria-label={t("إلى", "To")} type="time" value={f.endTime} onChange={(e) => setF({ ...f, endTime: e.target.value })} />
          <input aria-label={t("المكان", "Location")} placeholder={t("المكان", "Location")} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} />
          <button className="primary">{t("إضافة", "Add")}</button>
        </form>)}
    </div>
  );
}

export function Messages({ c }: { c: Ctx }) {
  const { t } = usePrefs();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [open, setOpen] = useState<any>(null);
  const [reply, setReply] = useState("");
  const [people, setPeople] = useState<{ id: string; name: string; role: string }[]>([]);
  const [nt, setNt] = useState({ subject: "", body: "", to: [] as string[] });
  const [composing, setComposing] = useState(false);
  const load = useCallback(async () => { try { setThreads((await api("/threads", { locale: c.locale })).items.filter((x: Thread) => x.sectionId === c.sectionId)); } catch (x: any) { c.setErr(x.message); } }, [c]);
  useEffect(() => { void load(); }, [load]);
  const roleName = (r: string) => ({ staff: t("معلم", "Staff"), student: t("طالب", "Student"), guardian: t("ولي أمر", "Guardian") } as Record<string, string>)[r] ?? r;
  async function openThread(id: string) { try { setOpen(await api(`/threads/${id}`, { locale: c.locale })); await load(); window.dispatchEvent(new Event("lms:notifications-changed")); } catch (x: any) { c.setErr(x.message); } }
  async function compose() { setComposing(true); try { setPeople((await api(`/courses/${c.sectionId}/messageable`, { locale: c.locale })).items); } catch (x: any) { c.setErr(x.message); } }

  if (open) return (
    <div className="card">
      <div className="row"><button onClick={() => setOpen(null)}>{t("رجوع", "Back")}</button><h3 style={{ margin: 0 }}>{open.subject}</h3></div>
      {open.messages.map((m: any) => <div key={m.id} style={{ margin: "10px 0" }}><b>{m.sender}</b> <small>{fmt(m.createdAt, c.locale)}</small><p style={{ whiteSpace: "pre-wrap", margin: "4px 0" }}>{m.body}</p></div>)}
      <form onSubmit={(e) => { e.preventDefault(); c.setErr(null); void api(`/threads/${open.id}/messages`, { body: { body: reply }, locale: c.locale }).then(() => { setReply(""); return openThread(open.id); }).catch((x) => c.setErr(x.message)); }}>
        <label htmlFor="rp">{t("الرد", "Reply")}</label><textarea id="rp" rows={3} required value={reply} onChange={(e) => setReply(e.target.value)} />
        <p><button className="primary">{t("إرسال", "Send")}</button></p>
      </form>
    </div>
  );

  return (
    <>
      <p><button className="primary" onClick={compose}>{t("رسالة جديدة", "New message")}</button></p>
      {composing && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); c.setErr(null); void api(`/courses/${c.sectionId}/threads`, { body: { subject: nt.subject, body: nt.body, recipientIds: nt.to }, locale: c.locale }).then(() => { setComposing(false); setNt({ subject: "", body: "", to: [] }); c.setOk(t("أُرسلت الرسالة", "Message sent")); return load(); }).catch((x) => c.setErr(x.message)); }}>
          <label htmlFor="mt">{t("إلى", "To")}</label>
          <select id="mt" multiple required size={Math.min(6, Math.max(3, people.length))} value={nt.to} onChange={(e) => setNt({ ...nt, to: [...e.target.selectedOptions].map((o) => o.value) })}>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name} ({roleName(p.role)})</option>)}
          </select>
          <label htmlFor="ms">{t("الموضوع", "Subject")}</label><input id="ms" required minLength={2} value={nt.subject} onChange={(e) => setNt({ ...nt, subject: e.target.value })} />
          <label htmlFor="mb">{t("الرسالة", "Message")}</label><textarea id="mb" rows={3} required value={nt.body} onChange={(e) => setNt({ ...nt, body: e.target.value })} />
          <p><button className="primary">{t("إرسال", "Send")}</button> <button type="button" onClick={() => setComposing(false)}>{t("إلغاء", "Cancel")}</button></p>
        </form>)}
      {threads.length === 0 && <div className="card">{t("لا توجد رسائل", "No messages")}</div>}
      {threads.map((x) => (
        <button key={x.id} className="card" style={{ width: "100%", textAlign: "start", display: "block" }} onClick={() => openThread(x.id)}>
          <b>{x.unread ? "● " : ""}{x.subject}</b><br /><small>{x.participants.map((p) => p.name).join("، ")}</small><br /><small>{x.last?.preview}</small>
        </button>))}
    </>
  );
}
