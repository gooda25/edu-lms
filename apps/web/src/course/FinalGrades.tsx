"use client";
import { useCallback, useEffect, useState } from "react";
import { HelpTip } from "@/components";
import { api, apiDownload } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { type Ctx, fmt } from "./shared";

type Row = { studentId: string; name: string; percent: string; letter: string; points: string };
type Res = { finalized: boolean; finalizedAt?: string; items: Row[] };

// الدرجات النهائية بالحروف: المحرر بيقفل ويعدّل بسبب مكتوب، والطالب وولي الأمر بيشوفوا النتيجة بعد الإقفال
export default function FinalGrades({ c }: { c: Ctx }) {
  const { t } = usePrefs();
  const [r, setR] = useState<Res | null>(null);
  const load = useCallback(async () => { try { setR(await api(`/courses/${c.sectionId}/final-grades`, { locale: c.locale })); } catch (x: any) { c.setErr(x.message); } }, [c]);
  useEffect(() => { void load(); }, [load]);
  if (!r || c.role === "grader") return null;
  const editor = c.role === "editor";

  async function finalize(allowUngraded = false) {
    c.setErr(null);
    try {
      const x = await api(`/courses/${c.sectionId}/finalize`, { body: { allowUngraded }, locale: c.locale });
      c.setOk(t(`تم إقفال الدرجات النهائية لـ${x.result.students} طالبًا`, `Final grades locked for ${x.result.students} students`));
      await load();
    } catch (x: any) {
      if (x.code === "ungraded_work" && confirm(t(`${x.message}. الإقفال يتجاهل هذه الأعمال. هل تتابع؟`, `${x.message}. Locking will ignore them. Continue?`))) return finalize(true);
      c.setErr(x.message);
    }
  }
  async function amend(row: Row) {
    const percent = Number(prompt(t(`الدرجة الجديدة لـ${row.name} (من 0 إلى 100)`, `New percent for ${row.name} (0 to 100)`), row.percent));
    if (Number.isNaN(percent)) return;
    const reason = prompt(t("سبب التعديل (إجباري)", "Reason for the change (required)"));
    if (!reason) return;
    c.setErr(null);
    try { await api(`/courses/${c.sectionId}/final-grades/${row.studentId}/amend`, { body: { percent, reason }, locale: c.locale }); c.setOk(t("تم التعديل وتسجيل السبب", "Changed and the reason was recorded")); await load(); } catch (x: any) { c.setErr(x.message); }
  }

  return (
    <div className="card" aria-label={t("الدرجات النهائية", "Final grades")}>
      <h3>{t("الدرجات النهائية", "Final grades")} <HelpTip>{t("الإقفال يحسب الدرجة والحرف لكل طالب ويجمّدها. التسليم الغائب بعد موعده يحسب صفرًا. بعد الإقفال لا يتغير شيء إلا بتعديل مسبَّب ومسجَّل.", "Locking calculates the percent and letter for every student and freezes them. A missing submission after its deadline counts as zero. After locking, changes need a written reason and are logged.")}</HelpTip></h3>
      {!r.finalized ? (
        editor ? <p><button className="primary" onClick={() => confirm(t("إقفال الدرجات النهائية للشعبة؟", "Lock final grades for this section?")) && finalize()}>{t("إقفال الدرجات النهائية", "Lock final grades")}</button></p>
          : <p>{t("لم تُعتمد الدرجات النهائية بعد", "Final grades are not published yet")}</p>
      ) : (<>
        <p><small>{t("أُقفلت في", "Locked on")} {fmt(r.finalizedAt, c.locale)}</small></p>
        <div className="table-wrap"><table>
          <thead><tr>{editor && <th>{t("الطالب", "Student")}</th>}<th>{t("النسبة", "Percent")}</th><th>{t("الحرف", "Letter")}</th><th>{t("النقاط", "Points")}</th>{editor && <th />}</tr></thead>
          <tbody>{r.items.map((g) => (
            <tr key={g.studentId}>{editor && <td>{g.name}</td>}<td>{g.percent}%</td><td><b>{g.letter}</b></td><td>{g.points}</td>
              {editor && <td><button onClick={() => amend(g)}>{t("تعديل", "Amend")}</button></td>}</tr>))}</tbody></table></div>
        {editor && <p><button onClick={() => apiDownload(`/courses/${c.sectionId}/final-grades.csv`, "final-grades.csv", c.locale).catch((x) => c.setErr(x.message))}>{t("تصدير CSV", "Export CSV")}</button></p>}
      </>)}
    </div>
  );
}
