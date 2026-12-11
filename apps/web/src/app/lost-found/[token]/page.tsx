"use client";
import { use, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";

type Item = { id: string; title: string; description: string; foundPlace: string | null; photos: string[] };
const EMPTY = { studentName: "", guardianName: "", contact: "", section: "", grade: "", classroom: "", lostAt: "", message: "", website: "" };

// الصفحة العامة للمفقودات: من غير دخول وبدون أي اسم. ولي الأمر يطلب الاستلام ببيانات تثبت أنه الصاحب.
export default function PublicLostFound({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const { t, locale } = usePrefs();
  const [data, setData] = useState<{ school: { name: string }; items: Item[]; sections: string[]; grades: string[] } | null>(null);
  const [missing, setMissing] = useState(false);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [f, setF] = useState(EMPTY);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  useEffect(() => { api(`/lost-found/public/${token}?q=${encodeURIComponent(q)}`, { locale }).then(setData).catch(() => setMissing(true)); }, [token, q, locale]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    try { await api(`/lost-found/public/${token}/claim/${open}`, { body: f, locale }); setOk(true); setOpen(null); setF(EMPTY); } catch (x: any) { setErr(x.message); }
  };
  if (missing) return <main className="container"><div className="card"><h1>{t("الصفحة غير متاحة", "This page is not available")}</h1></div></main>;
  if (!data) return null;
  return (
    <main className="container">
      <h1>{t("المفقودات", "Lost and found")}: {data.school.name}</h1>
      {ok && <div className="msg-ok" role="status">{t("تم إرسال طلبك، سيتواصل معك مسؤول المدرسة", "Your request was sent. The school will contact you.")}</div>}
      {err && <div className="msg-err" role="alert">{err}</div>}
      <p><label htmlFor="pq">{t("بحث", "Search")}</label> <input id="pq" value={q} onChange={(e) => setQ(e.target.value)} /></p>
      {data.items.length === 0 && <div className="card">{t("لا توجد أغراض معروضة", "No items on display")}</div>}
      {data.items.map((it) => (
        <article className="card" key={it.id} aria-label={it.title}>
          <h2 style={{ fontSize: "1.1rem" }}>{it.title}</h2>
          {it.foundPlace && <p>{it.foundPlace}</p>}{it.description && <p>{it.description}</p>}
          <div className="row">{/* eslint-disable-next-line @next/next/no-img-element */}{it.photos.map((u, i) => <img key={i} src={u} alt={it.title} loading="lazy" style={{ maxWidth: "100%", borderRadius: 8 }} />)}</div>
          <p><button className="primary" onClick={() => { setOpen(it.id); setOk(false); }}>{t("هذا غرض ابني", "This is my child's")}</button></p>
          {open === it.id && (
            <form onSubmit={send}>
              <div style={{ position: "absolute", left: "-9999px" }} aria-hidden="true"><input tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></div>
              <label htmlFor="pn">{t("اسم الطالب رباعيًا", "Student full name (four parts)")}</label><input id="pn" required value={f.studentName} onChange={(e) => setF({ ...f, studentName: e.target.value })} />
              <label htmlFor="pg">{t("اسم ولي الأمر", "Guardian name")}</label><input id="pg" required value={f.guardianName} onChange={(e) => setF({ ...f, guardianName: e.target.value })} />
              <label htmlFor="pc">{t("رقم الهاتف", "Phone")}</label><input id="pc" required dir="ltr" inputMode="tel" value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })} />
              <div className="grid2">
                <div><label htmlFor="ps">{t("القسم أو الكلية", "Section or college")}</label><input id="ps" required list="pl-sections" value={f.section} onChange={(e) => setF({ ...f, section: e.target.value })} /><datalist id="pl-sections">{data.sections.map((s) => <option key={s} value={s} />)}</datalist></div>
                <div><label htmlFor="pgr">{t("الصف الدراسي", "Grade")}</label><input id="pgr" required list="pl-grades" value={f.grade} onChange={(e) => setF({ ...f, grade: e.target.value })} /><datalist id="pl-grades">{data.grades.map((s) => <option key={s} value={s} />)}</datalist></div>
                <div><label htmlFor="pcl">{t("رقم الفصل", "Class number")}</label><input id="pcl" required value={f.classroom} onChange={(e) => setF({ ...f, classroom: e.target.value })} /></div>
                <div><label htmlFor="pl">{t("متى فُقد", "When it was lost")}</label><input id="pl" required value={f.lostAt} onChange={(e) => setF({ ...f, lostAt: e.target.value })} /></div>
              </div>
              <p><button className="primary">{t("إرسال الطلب", "Send request")}</button></p>
            </form>)}
        </article>))}
    </main>
  );
}
