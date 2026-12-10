"use client";
import { useCallback, useEffect, useState } from "react";
import { AdminNav, HelpTip, Msg, TopBar } from "@/components";
import { api, apiDownload } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { can, useUserSession } from "@/lib/useUserSession";

type Row = { id: string; studentNo: string; name: string; email: string; status: string; unit: { name: string } | null };
type Detail = { id: string; studentNo: string; name: string; status: string; gender: string | null; birthDate: string | null; unit: { name: string } | null; nationalId: string | null; guardians: { id: string; name: string; relation: string; email?: string; phone?: string }[]; sections: { id: string; name: string; course: string; term: string; kind: string }[] };

export default function Students() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [st, setSt] = useState({ status: "graduated", reason: "" });

  const load = useCallback(async () => {
    setErr(null);
    try {
      const r = await api(`/admin/people/students?take=50&skip=${(page - 1) * 50}&q=${encodeURIComponent(q)}`, { locale });
      setRows(r.items); setTotal(r.total);
    } catch (x: any) { setErr(x.message); }
  }, [page, q, locale]);
  useEffect(() => { if (ready) void load(); }, [ready, load]);
  if (!ready || !me) return null;

  const open = async (id: string) => { setErr(null); setOk(null); try { setDetail(await api(`/admin/people/students/${id}`, { locale })); } catch (x: any) { setErr(x.message); } };
  const statusLabel = (s: string) => ({ active: t("نشط", "Active"), graduated: t("متخرج", "Graduated"), transferred: t("منقول", "Transferred"), withdrawn: t("منسحب", "Withdrawn") } as Record<string, string>)[s] ?? s;
  const kindLabel = (k: string) => ({ class: t("فصل", "Class"), lecture: t("محاضرة", "Lecture"), tutorial: t("سكشن", "Tutorial"), lab: t("معمل", "Lab") } as Record<string, string>)[k] ?? k;

  async function changeStatus(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    try { await api(`/admin/people/students/${detail!.id}/status`, { body: st, locale }); setOk(t("تم تحديث الحالة", "Status updated")); setSt({ ...st, reason: "" }); await open(detail!.id); void load(); } catch (x: any) { setErr(x.message); }
  }

  return (
    <>
      <TopBar title={t("الطلاب", "Students")} />
      <main className="container">
        <AdminNav permissions={me.permissions} />
        <Msg err={err} ok={ok} />
        <div className="card row">
          <input aria-label={t("بحث", "Search")} placeholder={t("بحث بالاسم أو رقم الطالب", "Search by name or number")} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} style={{ flex: 1 }} />
          {can(me, "student.manage") && <button onClick={() => apiDownload("/admin/people/students/export.csv", "students.csv", locale).catch((x) => setErr(x.message))}>{t("تصدير CSV", "Export CSV")}</button>}
        </div>
        <div className="card table-wrap"><table>
          <thead><tr><th>{t("الرقم", "No.")}</th><th>{t("الاسم", "Name")}</th><th>{t("الصف", "Grade")}</th><th>{t("الحالة", "Status")}</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}><td dir="ltr">{r.studentNo}</td><td>{r.name}</td><td>{r.unit?.name ?? "-"}</td><td>{statusLabel(r.status)}</td><td><button onClick={() => open(r.id)}>{t("عرض", "View")}</button></td></tr>
          ))}</tbody></table>
          <div className="row" style={{ marginTop: 8 }}>
            <button disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("السابق", "Previous")}</button>
            <span>{t(`الإجمالي ${total}`, `Total ${total}`)}</span>
            <button disabled={page * 50 >= total} onClick={() => setPage(page + 1)}>{t("التالي", "Next")}</button>
          </div>
        </div>
        {detail && (
          <div className="card">
            <h3>{detail.name} <HelpTip>{t("الرقم القومي يظهر مقنّعًا، وكل فتح لملف طالب يُسجَّل في سجل التدقيق.", "National ID is masked, and every view of a student file is audited.")}</HelpTip></h3>
            <div className="grid2">
              <p>{t("الرقم", "No.")}: <span dir="ltr">{detail.studentNo}</span></p>
              <p>{t("الصف", "Grade")}: {detail.unit?.name ?? "-"}</p>
              <p>{t("الحالة", "Status")}: {statusLabel(detail.status)}</p>
              <p>{t("الرقم القومي", "National ID")}: <span dir="ltr">{detail.nationalId ?? "-"}</span></p>
            </div>
            <h3>{t("أولياء الأمور", "Guardians")}</h3>
            <ul>{detail.guardians.map((g) => <li key={g.id}>{g.name} ({g.relation}){g.email ? <> - <span dir="ltr">{g.email}</span></> : null}</li>)}</ul>
            <h3>{t("الشعب", "Sections")}</h3>
            <ul>{detail.sections.map((s) => <li key={s.id}>{s.course} / {s.name} ({kindLabel(s.kind)}) - {s.term}</li>)}</ul>
            {can(me, "student.manage") && (
              <form onSubmit={changeStatus} className="row">
                <select aria-label={t("الحالة", "Status")} value={st.status} onChange={(e) => setSt({ ...st, status: e.target.value })}>
                  <option value="graduated">{t("متخرج", "Graduated")}</option><option value="transferred">{t("منقول", "Transferred")}</option><option value="withdrawn">{t("منسحب", "Withdrawn")}</option><option value="active">{t("إعادة تفعيل", "Reactivate")}</option>
                </select>
                <input aria-label={t("السبب", "Reason")} placeholder={t("السبب (إجباري)", "Reason (required)")} required minLength={3} value={st.reason} onChange={(e) => setSt({ ...st, reason: e.target.value })} style={{ flex: 1 }} />
                <button className="danger">{t("تحديث الحالة", "Update status")}</button>
              </form>
            )}
          </div>
        )}
      </main>
    </>
  );
}
