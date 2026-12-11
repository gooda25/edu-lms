"use client";
import { useCallback, useEffect, useState } from "react";
import { HelpTip } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import type { Ctx } from "./shared";

type Obj = { id: string; code: string; title: string };
type Cell = { objectiveId: string; percent: number | null; level: "none" | "beginning" | "developing" | "proficient"; evidence: number };
type Report = { objectives: Obj[]; thresholds: { proficient: number; developing: number }; rows: { student: { id: string; name: string }; objectives: Cell[] }[]; summary?: { objectiveId: string; levels: Record<string, number> }[] };

// المستوى بنص مش باللون بس، عشان يبان لكل المستخدمين
const LEVEL: Record<Cell["level"], [string, string]> = { none: ["لا بيانات", "No data"], beginning: ["بداية", "Beginning"], developing: ["في تقدّم", "Developing"], proficient: ["متقن", "Proficient"] };

export default function Mastery({ c }: { c: Ctx }) {
  const { t } = usePrefs();
  const [rep, setRep] = useState<Report | null>(null);
  const [f, setF] = useState({ code: "", title: "" });
  const [recs, setRecs] = useState<{ objective: Obj; percent: number | null; lessons: { id: string; title: string }[] }[]>([]);
  const editor = c.role === "editor";
  const load = useCallback(async () => { try { setRep(await api(`/courses/${c.sectionId}/mastery`, { locale: c.locale })); } catch (x: any) { c.setErr(x.message); } }, [c]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (c.role === "student") api(`/courses/${c.sectionId}/recommendations`, { locale: c.locale }).then((r) => setRecs(r.items)).catch(() => setRecs([])); }, [c.role, c.sectionId, c.locale]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault(); c.setErr(null);
    try { await api(`/courses/${c.sectionId}/objectives`, { body: { code: f.code, title: f.title }, locale: c.locale }); setF({ code: "", title: "" }); c.setOk(t("أُضيف الهدف", "Objective added")); await load(); } catch (x: any) { c.setErr(x.message); }
  };
  const del = async (id: string) => { if (!confirm(t("حذف الهدف؟ سيُفك ربطه بالأسئلة والتكليفات.", "Delete the objective? It will be unlinked from questions and assignments."))) return; try { await api(`/courses/objectives/${id}`, { method: "DELETE", locale: c.locale }); await load(); } catch (x: any) { c.setErr(x.message); } };

  return (
    <>
      {editor && (
        <form className="card" onSubmit={add}>
          <h3>{t("أهداف التعلّم", "Learning objectives")} <HelpTip>{t("اربط أسئلة الاختبارات والتكليفات بالأهداف، ويظهر إتقان كل طالب لكل هدف هنا.", "Link quiz questions and assignments to objectives, and each student's mastery shows here.")}</HelpTip></h3>
          <div className="grid2">
            <div><label htmlFor="oc">{t("الكود", "Code")}</label><input id="oc" required maxLength={30} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></div>
            <div><label htmlFor="ot">{t("العنوان", "Title")}</label><input id="ot" required minLength={2} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
          </div>
          <p><button className="primary">{t("إضافة هدف", "Add objective")}</button></p>
        </form>)}
      {rep && rep.objectives.length === 0 && <div className="card">{t("لا توجد أهداف تعلّم بعد", "No learning objectives yet")}</div>}
      {rep && rep.objectives.length > 0 && (
        <div className="card">
          <h3>{t("تقرير الإتقان", "Mastery report")} <HelpTip>{t(`متقن من ${rep.thresholds.proficient}% وفي تقدّم من ${rep.thresholds.developing}%. النسبة من أسئلة الاختبارات والتكليفات المصحّحة المربوطة بالهدف.`, `Proficient from ${rep.thresholds.proficient}%, developing from ${rep.thresholds.developing}%. Based on linked quiz questions and graded assignments.`)}</HelpTip></h3>
          <div className="table-wrap"><table>
            <caption className="sr-only">{t("إتقان الطلاب لأهداف المقرر", "Student mastery of course objectives")}</caption>
            <thead><tr><th scope="col">{t("الطالب", "Student")}</th>{rep.objectives.map((o) => <th scope="col" key={o.id}>{o.code}<br /><small>{o.title}</small>{editor && <> <button aria-label={t(`حذف الهدف ${o.code}`, `Delete objective ${o.code}`)} onClick={() => del(o.id)}>×</button></>}</th>)}</tr></thead>
            <tbody>
              {rep.rows.map((r) => <tr key={r.student.id}><th scope="row">{r.student.name}</th>{r.objectives.map((x) => <td key={x.objectiveId}>{t(...LEVEL[x.level])}{x.percent !== null && ` (${x.percent}%)`}</td>)}</tr>)}
              {rep.summary && <tr><th scope="row">{t("ملخص الشعبة (متقن)", "Class summary (proficient)")}</th>{rep.summary.map((s) => <td key={s.objectiveId}>{s.levels.proficient} / {rep.rows.length}</td>)}</tr>}
            </tbody>
          </table></div>
        </div>)}
      {c.role === "student" && recs.length > 0 && (
        <section className="card" aria-labelledby="rec-h">
          <h3 id="rec-h">{t("توصيات المذاكرة", "Study recommendations")}</h3>
          <ul>{recs.map((r) => <li key={r.objective.id}><b>{r.objective.code} {r.objective.title}</b>{r.percent !== null && ` (${r.percent}%)`}{r.lessons.length ? `: ${t("راجع", "review")} ${r.lessons.map((l) => l.title).join("، ")}` : ""}</li>)}</ul>
        </section>)}
    </>
  );
}
