"use client";
import { useCallback, useEffect, useState } from "react";
import { AdminNav, HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { useUserSession } from "@/lib/useUserSession";

type Band = { min: number; letter: string; points: number };
type Scale = { id: string; name: string; isDefault: boolean; bands: Band[] };
type Sec = { id: string; name: string; capacity: number | null; kind: string; course: { code: string; name: string }; term: { name: string }; _count: { enrollments: number } };
type Wait = { studentId: string; name: string; position: number };

// نظام الجامعة: مقاييس الحروف وإدارة الشُعب (الانتظار والتسجيل والنقل). التعديل لمن عنده صلاحية الإدارة الأكاديمية.
export default function University() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const [scales, setScales] = useState<Scale[]>([]);
  const [secs, setSecs] = useState<Sec[]>([]);
  const [secId, setSecId] = useState("");
  const [wait, setWait] = useState<Wait[]>([]);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ user: { id: string; name: string }; studentNo: string }[]>([]);
  const [sf, setSf] = useState({ name: "", isDefault: false, bands: [{ min: 90, letter: "A", points: 4 }, { min: 80, letter: "B", points: 3 }, { min: 70, letter: "C", points: 2 }, { min: 60, letter: "D", points: 1 }, { min: 0, letter: "F", points: 0 }] as Band[] });
  const [to, setTo] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const canEdit = !!me?.permissions.includes("academic.manage");
  const canScales = !!me?.permissions.includes("org.manage");
  const sec = secs.find((x) => x.id === secId);

  const load = useCallback(async () => {
    if (!ready) return;
    try {
      setScales((await api("/admin/academic/grade-scales", { locale })).items);
      setSecs((await api("/admin/academic/sections", { locale })).items);
    } catch (x: any) { setErr(x.message); }
  }, [ready, locale]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (secId) api(`/admin/academic/sections/${secId}/waitlist`, { locale }).then((r) => setWait(r.items)).catch(() => setWait([])); else setWait([]); }, [secId, locale, ok]);
  useEffect(() => { if (q.trim().length >= 2) api(`/admin/people/students?q=${encodeURIComponent(q)}`, { locale }).then((r) => setFound(r.items.slice(0, 8))).catch(() => setFound([])); else setFound([]); }, [q, locale]);
  if (!ready || !me) return null;

  const run = async (fn: () => Promise<string | void>) => { setErr(null); setOk(null); try { const m = await fn(); if (m) setOk(m); await load(); } catch (x: any) { setErr(x.message); } };
  const setBand = (i: number, k: keyof Band, v: string) => setSf({ ...sf, bands: sf.bands.map((b, j) => (j === i ? { ...b, [k]: k === "letter" ? v : Number(v) } : b)) });

  return (
    <>
      <TopBar title={t("الجامعة", "University")} />
      <main className="container">
        <AdminNav permissions={me.permissions} />
        <Msg err={err} ok={ok} />

        <section className="card" aria-labelledby="un-scales">
          <h3 id="un-scales">{t("مقاييس الحروف", "Letter scales")} <HelpTip>{t("حدود الدرجات المئوية والحرف والنقاط. المقياس الافتراضي يُطبَّق عند تثبيت الدرجات النهائية. تُراجَع القيم مع الجهة الأكاديمية قبل الاعتماد.", "Percent thresholds, letter and points. The default scale is used when final grades are locked. Review the values with your academic office before adopting.")}</HelpTip></h3>
          {scales.length === 0 && <p>{t("لا توجد مقاييس، يُستخدم المقياس الافتراضي للمنصة", "No scales, the platform default is used")}</p>}
          {scales.map((s) => <div key={s.id} className="table-wrap"><table><caption>{s.name} {s.isDefault && <b>({t("افتراضي", "default")})</b>}</caption><thead><tr><th>{t("من", "From")}</th><th>{t("الحرف", "Letter")}</th><th>{t("النقاط", "Points")}</th></tr></thead><tbody>{s.bands.map((b, i) => <tr key={i}><td>{b.min}%</td><td>{b.letter}</td><td>{b.points}</td></tr>)}</tbody></table></div>)}
          {canScales && (
            <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/admin/academic/grade-scales", { body: sf, locale }); return t("أُضيف المقياس", "Scale added"); }); }}>
              <label htmlFor="sn">{t("اسم المقياس", "Scale name")}</label><input id="sn" required maxLength={60} value={sf.name} onChange={(e) => setSf({ ...sf, name: e.target.value })} />
              {sf.bands.map((b, i) => (
                <div className="row" key={i}>
                  <input aria-label={t(`الحد الأدنى ${i + 1}`, `Minimum ${i + 1}`)} inputMode="decimal" value={b.min} onChange={(e) => setBand(i, "min", e.target.value)} style={{ width: 90 }} />
                  <input aria-label={t(`الحرف ${i + 1}`, `Letter ${i + 1}`)} value={b.letter} onChange={(e) => setBand(i, "letter", e.target.value)} style={{ width: 80 }} />
                  <input aria-label={t(`النقاط ${i + 1}`, `Points ${i + 1}`)} inputMode="decimal" value={b.points} onChange={(e) => setBand(i, "points", e.target.value)} style={{ width: 90 }} />
                  <button type="button" aria-label={t(`حذف الصف ${i + 1}`, `Remove row ${i + 1}`)} onClick={() => setSf({ ...sf, bands: sf.bands.filter((_, j) => j !== i) })}>×</button>
                </div>))}
              <p><button type="button" onClick={() => setSf({ ...sf, bands: [...sf.bands, { min: 0, letter: "", points: 0 }] })}>{t("إضافة صف", "Add row")}</button></p>
              <label style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}><input type="checkbox" style={{ width: "auto" }} checked={sf.isDefault} onChange={(e) => setSf({ ...sf, isDefault: e.target.checked })} />{t("اجعله الافتراضي", "Make default")}</label>
              <p><button className="primary">{t("حفظ المقياس", "Save scale")}</button></p>
            </form>)}
        </section>

        <section className="card" aria-labelledby="un-sec">
          <h3 id="un-sec">{t("الشُعب والانتظار", "Sections and waitlist")}</h3>
          <label htmlFor="us">{t("الشعبة", "Section")}</label>
          <select id="us" value={secId} onChange={(e) => { setSecId(e.target.value); setTo(""); }}><option value="">{t("اختر", "Choose")}</option>{secs.map((x) => <option key={x.id} value={x.id}>{x.course.code} {x.name} ({x.term.name})</option>)}</select>
          {sec && <p>{t(`المسجّلون ${sec._count.enrollments}`, `Enrolled ${sec._count.enrollments}`)}{sec.capacity ? ` / ${sec.capacity}` : ""}</p>}
          {sec && (<>
            <h4>{t("قايمة الانتظار", "Waitlist")}</h4>
            {wait.length === 0 ? <p>{t("لا أحد في الانتظار", "Nobody waiting")}</p> : <ol>{wait.map((w) => <li key={w.studentId}>{w.name} {canEdit && <button aria-label={t(`إلغاء ${w.name}`, `Remove ${w.name}`)} onClick={() => run(async () => { await api(`/admin/academic/sections/${secId}/drop`, { body: { studentId: w.studentId }, locale }); return t("أُلغي الطالب من الانتظار", "Removed from waitlist"); })}>{t("إلغاء", "Remove")}</button>}</li>)}</ol>}
            {canEdit && (<>
              <h4>{t("تسجيل طالب", "Enroll a student")} <HelpTip>{t("إن اكتملت الشعبة يُضاف الطالب لقايمة الانتظار تلقائيًا، ويُنقل للتسجيل عند خلو مقعد.", "If the section is full the student joins the waitlist and is promoted when a seat frees up.")}</HelpTip></h4>
              <label htmlFor="uq">{t("ابحث بالاسم أو الرقم", "Search by name or number")}</label><input id="uq" value={q} onChange={(e) => setQ(e.target.value)} />
              {found.map((f) => <p key={f.user.id}>{f.user.name} <small>{f.studentNo}</small> <button onClick={() => run(async () => { const r = await api(`/admin/academic/sections/${secId}/enroll`, { body: { studentId: f.user.id, waitlist: true }, locale }); setQ(""); return r.status === "waitlisted" ? t(`أُضيف للانتظار (الترتيب ${r.position})`, `Added to waitlist (position ${r.position})`) : t("تم التسجيل", "Enrolled"); })}>{t("تسجيل", "Enroll")}</button> <button onClick={() => run(async () => { if (!to) throw new Error(t("اختر الشعبة المنقول إليها", "Choose the target section")); await api(`/admin/academic/sections/${secId}/transfer`, { body: { studentId: f.user.id, toSectionId: to }, locale }); setQ(""); return t("تم النقل", "Transferred"); })}>{t("نقل إلى الشعبة المختارة", "Transfer to chosen section")}</button></p>)}
              <label htmlFor="ut">{t("شعبة النقل (نفس المقرر والفصل والنوع)", "Transfer target (same course, term and type)")}</label>
              <select id="ut" value={to} onChange={(e) => setTo(e.target.value)}><option value="">{t("اختر", "Choose")}</option>{secs.filter((x) => sec && x.id !== sec.id && x.course.code === sec.course.code && x.term.name === sec.term.name && x.kind === sec.kind).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            </>)}
          </>)}
        </section>
      </main>
    </>
  );
}
