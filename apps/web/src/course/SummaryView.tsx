"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";

type S = { overdue: { id: string; title: string; course: string; sectionId: string; dueAt: string }[]; upcoming: { type: string; id: string; title: string; course: string; sectionId: string; at: string }[]; recentGrades: { kind: string; id: string; title: string; course: string; score: string; maxPoints: string | null; percent: number | null; at: string }[]; attendance?: { days: number; present: number; absent: number; late: number; excused: number; recent: { date: string; status: string }[] } | null };

// الملخص اليومي: متأخر، قادم خلال أسبوع، ودرجات آخر أسبوعين. نفس الشكل للطالب ولولي الأمر.
export default function SummaryView({ path, locale, onError }: { path: string; locale: string; onError: (m: string | null) => void }) {
  const { t } = usePrefs();
  const [s, setS] = useState<S | null>(null);
  useEffect(() => { setS(null); api(path, { locale }).then(setS).catch((x) => onError(x.message)); }, [path, locale, onError]);
  if (!s) return null;
  const d = (v: string) => new Date(v).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const link = (sid: string, text: string) => <Link href={`/courses/${sid}`}>{text}</Link>;
  const kind = (k: string) => (k === "quiz_closes" ? t("اختبار يغلق", "Quiz closes") : t("موعد تسليم", "Due"));
  return (
    <>
      <div className="card" aria-label={t("متأخر", "Overdue")}>
        <h3>{t("متأخر عن التسليم", "Overdue")} ({s.overdue.length})</h3>
        {s.overdue.length === 0 ? <p>{t("لا شيء متأخر", "Nothing overdue")}</p> : <ul>{s.overdue.map((a) => <li key={a.id}>{link(a.sectionId, a.title)} <small>({a.course}) {d(a.dueAt)}</small></li>)}</ul>}
      </div>
      <div className="card">
        <h3>{t("قادم خلال أسبوع", "Due this week")} ({s.upcoming.length})</h3>
        {s.upcoming.length === 0 ? <p>{t("لا شيء قادم", "Nothing coming up")}</p> : <ul>{s.upcoming.map((a) => <li key={a.type + a.id}>{kind(a.type)}: {link(a.sectionId, a.title)} <small>({a.course}) {d(a.at)}</small></li>)}</ul>}
      </div>
      {s.attendance && (
        <div className="card" aria-label={t("الحضور", "Attendance")}>
          <h3>{t("الحضور آخر 30 يومًا", "Attendance, last 30 days")}</h3>
          <p>{t(`حضور ${s.attendance.present}`, `Present ${s.attendance.present}`)} | {t(`غياب ${s.attendance.absent}`, `Absent ${s.attendance.absent}`)} | {t(`تأخر ${s.attendance.late}`, `Late ${s.attendance.late}`)} | {t(`بعذر ${s.attendance.excused}`, `Excused ${s.attendance.excused}`)}</p>
          {s.attendance.recent.length > 0 && <ul>{s.attendance.recent.map((r) => <li key={r.date + r.status}>{r.date}: {r.status === "absent" ? t("غياب", "Absent") : r.status === "late" ? t("تأخر", "Late") : t("بعذر", "Excused")}</li>)}</ul>}
        </div>)}
      <div className="card">
        <h3>{t("آخر الدرجات", "Recent grades")}</h3>
        {s.recentGrades.length === 0 ? <p>{t("لا درجات جديدة", "No new grades")}</p> : (
          <div className="table-wrap"><table><thead><tr><th>{t("العمل", "Work")}</th><th>{t("المقرر", "Course")}</th><th>{t("الدرجة", "Grade")}</th></tr></thead>
            <tbody>{s.recentGrades.map((g) => <tr key={g.kind + g.id}><td>{g.title}</td><td>{g.course}</td><td>{g.score}{g.maxPoints ? ` / ${g.maxPoints}` : ""}{g.percent !== null ? ` (${g.percent}%)` : ""}</td></tr>)}</tbody></table></div>)}
      </div>
    </>
  );
}
