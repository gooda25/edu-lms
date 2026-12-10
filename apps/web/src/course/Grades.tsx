"use client";
import { useCallback, useEffect, useState } from "react";
import { HelpTip } from "@/components";
import { api, apiDownload } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { type Ctx } from "./shared";

export default function Grades({ c }: { c: Ctx }) {
  const { t } = usePrefs();
  const [book, setBook] = useState<any>(null);
  const [mine, setMine] = useState<any>(null);
  const [kids, setKids] = useState<{ id: string; name: string }[]>([]);
  const [kid, setKid] = useState("");
  const [cat, setCat] = useState({ name: "", weightPercent: "" });
  const [mi, setMi] = useState({ title: "", maxPoints: "10" });
  const [edit, setEdit] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      if (c.role === "editor" || c.role === "grader") setBook(await api(`/courses/${c.sectionId}/gradebook`, { locale: c.locale }));
      else if (c.role === "student") setMine(await api(`/courses/${c.sectionId}/my-grades`, { locale: c.locale }));
      else if (c.role === "guardian") {
        const ch = (await api("/me/children", { locale: c.locale })).items.filter((k: any) => !k.consentRequired);
        setKids(ch); const id = kid || ch[0]?.id; if (id) { setKid(id); setMine(await api(`/courses/${c.sectionId}/children/${id}/grades`, { locale: c.locale })); }
      }
    } catch (x: any) { c.setErr(x.message); }
  }, [c, kid]);
  useEffect(() => { void load(); }, [load]);
  const run = async (fn: () => Promise<void>) => { c.setErr(null); try { await fn(); await load(); } catch (x: any) { c.setErr(x.message); } };
  const statusText = (s: string) => ({ graded: "", submitted: t("بانتظار التصحيح", "Awaiting grade"), missing: t("لم يسلّم", "Missing"), pending: "-" } as Record<string, string>)[s] ?? s;

  if (mine) return (
    <div className="card">
      {c.role === "guardian" && kids.length > 1 && <select aria-label={t("الابن", "Child")} value={kid} onChange={(e) => setKid(e.target.value)}>{kids.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</select>}
      <h3>{t("المجموع", "Total")}: {mine.total ? `${mine.total}%` : "-"} <HelpTip>{t("يُحسب من الدرجات المسلَّمة فقط. الأعمال غير المصححة لا تدخل في المجموع.", "Calculated from released grades only. Ungraded work is not included.")}</HelpTip></h3>
      <div className="table-wrap"><table><thead><tr><th>{t("العنصر", "Item")}</th><th>{t("الدرجة", "Grade")}</th><th>{t("من", "Of")}</th></tr></thead>
        <tbody>{mine.items.map((i: any) => <tr key={i.key}><td>{i.title}</td><td>{i.score ?? statusText(i.status)}</td><td>{i.maxPoints}</td></tr>)}</tbody></table></div>
      {mine.categories.length > 0 && <p>{mine.categories.map((k: any) => `${k.name} (${k.weightPercent}%): ${k.percent ?? "-"}`).join("  |  ")}</p>}
    </div>
  );
  if (!book) return null;
  return (
    <>
      {c.role === "editor" && (
        <div className="card">
          <h3>{t("فئات الدرجات والأوزان", "Grade categories and weights")} <HelpTip>{t("مجموع الأوزان لا يزيد عن 100. الأعمال بلا فئة تأخذ الباقي من 100.", "Weights cannot exceed 100. Unassigned work takes the remainder of 100.")}</HelpTip></h3>
          <form className="row" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api(`/courses/${c.sectionId}/categories`, { body: { name: cat.name, weightPercent: Number(cat.weightPercent) }, locale: c.locale }); setCat({ name: "", weightPercent: "" }); }); }}>
            <input aria-label={t("اسم الفئة", "Category")} placeholder={t("اسم الفئة", "Category")} required value={cat.name} onChange={(e) => setCat({ ...cat, name: e.target.value })} />
            <input aria-label={t("الوزن %", "Weight %")} placeholder="%" style={{ width: 90 }} inputMode="decimal" required value={cat.weightPercent} onChange={(e) => setCat({ ...cat, weightPercent: e.target.value })} />
            <button className="primary">{t("إضافة", "Add")}</button></form>
          <ul>{book.categories.map((k: any) => <li key={k.id}>{k.name}: {k.weightPercent}%</li>)}</ul>
          <form className="row" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api(`/courses/${c.sectionId}/manual-items`, { body: { title: mi.title, maxPoints: Number(mi.maxPoints), publish: true }, locale: c.locale }); setMi({ ...mi, title: "" }); }); }}>
            <input aria-label={t("عنصر يدوي", "Manual item")} placeholder={t("عنصر يدوي (مشاركة...)", "Manual item (participation...)")} required value={mi.title} onChange={(e) => setMi({ ...mi, title: e.target.value })} />
            <input aria-label={t("الدرجة الكاملة", "Max")} style={{ width: 90 }} inputMode="decimal" value={mi.maxPoints} onChange={(e) => setMi({ ...mi, maxPoints: e.target.value })} />
            <button>{t("إضافة عنصر", "Add item")}</button>
            <button type="button" onClick={() => apiDownload(`/courses/${c.sectionId}/gradebook.csv`, "gradebook.csv", c.locale).catch((x) => c.setErr(x.message))}>{t("تصدير CSV", "Export CSV")}</button></form>
        </div>)}
      <div className="card table-wrap"><table>
        <thead><tr><th>{t("الطالب", "Student")}</th>{book.items.map((i: any) => <th key={i.key}>{i.title}<br /><small>({i.maxPoints})</small></th>)}<th>{t("المجموع %", "Total %")}</th></tr></thead>
        <tbody>{book.students.map((s: any) => (
          <tr key={s.id}><td>{s.name}</td>
            {book.items.map((i: any) => { const cell = s.cells[i.key]; return (
              <td key={i.key}>{i.kind === "manual"
                ? <input aria-label={`${s.name} ${i.title}`} style={{ width: 70 }} inputMode="decimal" value={edit[`${i.id}:${s.id}`] ?? cell.score ?? ""} onChange={(e) => setEdit({ ...edit, [`${i.id}:${s.id}`]: e.target.value })}
                    onBlur={() => { const v = edit[`${i.id}:${s.id}`]; if (v === undefined) return; void run(async () => { await api(`/courses/manual-items/${i.id}/scores`, { method: "PUT", body: { scores: [{ studentId: s.id, score: v === "" ? null : Number(v) }] }, locale: c.locale }); setEdit((e) => { const n = { ...e }; delete n[`${i.id}:${s.id}`]; return n; }); }); }} />
                : cell.score ?? statusText(cell.status)}</td>); })}
            <td><b>{s.total ?? "-"}</b></td></tr>))}</tbody></table></div>
    </>
  );
}
