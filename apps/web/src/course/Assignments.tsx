"use client";
import { Fragment, useCallback, useEffect, useState } from "react";
import { HelpTip } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { uploadChunked } from "@/lib/upload";
import { RubricEditor, RubricGrader, RubricResult } from "./Rubric";
import Groups from "./Groups";
import { type Ctx, fmt, isStaff, openFile } from "./shared";

type A = { id: string; title: string; instructions: string | null; dueAt: string | null; maxPoints: string; submissionType: string; allowLate: boolean; allowResubmit: boolean; published: boolean; submissionCount?: number; mySubmission?: { attempt: number; submittedAt: string; late: boolean; graded: boolean; score: string | null } | null };
type Sub = { id: string; student: { id: string; name: string }; attempt: number; text: string | null; fileIds: string[]; submittedAt: string; late: boolean; score: string | null; feedback: string | null; graded: boolean; returned: boolean };

export default function Assignments({ c }: { c: Ctx }) {
  const { t } = usePrefs();
  const [list, setList] = useState<A[]>([]);
  const [f, setF] = useState({ title: "", instructions: "", maxPoints: "20", dueAt: "", latePenaltyPercent: "0", submissionType: "both", objectiveId: "", groupMode: false });
  const [sim, setSim] = useState<{ threshold: number; items: { submissionId: string; student: { name: string }; percent: number; flagged: boolean; checked: boolean; similarTo: { name: string } | null }[] } | null>(null);
  const [objs, setObjs] = useState<{ id: string; code: string; title: string }[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [subs, setSubs] = useState<{ submissions: Sub[]; missing: { id: string; name: string }[] } | null>(null);
  const [mine, setMine] = useState<any>(null);
  const [sub, setSub] = useState({ text: "" });
  const [files, setFiles] = useState<File[]>([]);
  const [grade, setGrade] = useState<Record<string, { score: string; feedback: string }>>({});
  const editor = c.role === "editor";

  const load = useCallback(async () => { try { setList((await api(`/courses/${c.sectionId}/assignments`, { locale: c.locale })).items); } catch (x: any) { c.setErr(x.message); } }, [c]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (editor) api(`/courses/${c.sectionId}/objectives`, { locale: c.locale }).then((r) => setObjs(r.items)).catch(() => undefined); }, [editor, c.sectionId, c.locale]);
  const run = async (fn: () => Promise<void>) => { c.setErr(null); c.setOk(null); try { await fn(); await load(); } catch (x: any) { c.setErr(x.message); } };

  async function show(a: A) {
    setOpen(a.id); setSubs(null); setMine(null); setSim(null);
    try {
      if (isStaff(c.role)) setSubs(await api(`/courses/assignments/${a.id}/submissions`, { locale: c.locale }));
      else if (c.role === "student") setMine(await api(`/courses/assignments/${a.id}/mine`, { locale: c.locale }));
    } catch (x: any) { c.setErr(x.message); }
  }
  async function submit(a: A) {
    await run(async () => {
      const fileIds: string[] = [];
      for (const file of files) fileIds.push(await uploadChunked(file, c.sectionId, "submission"));
      await api(`/courses/assignments/${a.id}/submit`, { body: { text: sub.text || undefined, fileIds }, locale: c.locale });
      setSub({ text: "" }); setFiles([]); c.setOk(t("تم التسليم", "Submitted")); await show(a);
    });
  }

  return (
    <>
      <Groups c={c} />
      {editor && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); void run(async () => {
          await api(`/courses/${c.sectionId}/assignments`, { body: { title: f.title, instructions: f.instructions || undefined, maxPoints: Number(f.maxPoints), dueAt: f.dueAt ? new Date(f.dueAt).toISOString() : null, latePenaltyPercent: Number(f.latePenaltyPercent), submissionType: f.submissionType, objectiveId: f.objectiveId || null, groupMode: f.groupMode, publish: true }, locale: c.locale });
          setF({ ...f, title: "", instructions: "" });
        }); }}>
          <h3>{t("تكليف جديد", "New assignment")} <HelpTip>{t("يصل إشعار للطلاب وأولياء أمورهم عند النشر. نسبة خصم التأخير تُطبَّق على الدرجة عند التصحيح.", "Students and guardians are notified on publish. The late penalty applies to the grade when marking.")}</HelpTip></h3>
          <div className="grid2">
            <div><label htmlFor="at">{t("العنوان", "Title")}</label><input id="at" required minLength={2} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
            <div><label htmlFor="am">{t("الدرجة الكاملة", "Maximum points")}</label><input id="am" inputMode="decimal" required value={f.maxPoints} onChange={(e) => setF({ ...f, maxPoints: e.target.value })} /></div>
            <div><label htmlFor="ad">{t("آخر موعد", "Due")}</label><input id="ad" type="datetime-local" value={f.dueAt} onChange={(e) => setF({ ...f, dueAt: e.target.value })} /></div>
            <div><label htmlFor="ap">{t("خصم التأخير %", "Late penalty %")}</label><input id="ap" inputMode="numeric" value={f.latePenaltyPercent} onChange={(e) => setF({ ...f, latePenaltyPercent: e.target.value })} /></div>
            <div><label htmlFor="as">{t("نوع التسليم", "Submission type")}</label><select id="as" value={f.submissionType} onChange={(e) => setF({ ...f, submissionType: e.target.value })}><option value="both">{t("نص وملفات", "Text and files")}</option><option value="text">{t("نص فقط", "Text only")}</option><option value="file">{t("ملفات فقط", "Files only")}</option></select></div>
            {objs.length > 0 && <div><label htmlFor="ao">{t("هدف التعلّم", "Learning objective")}</label><select id="ao" value={f.objectiveId} onChange={(e) => setF({ ...f, objectiveId: e.target.value })}><option value="">{t("بدون", "None")}</option>{objs.map((o) => <option key={o.id} value={o.id}>{o.code} {o.title}</option>)}</select></div>}
          </div>
          <p><label><input type="checkbox" style={{ width: "auto" }} checked={f.groupMode} onChange={(e) => setF({ ...f, groupMode: e.target.checked })} /> {t("تكليف جماعي", "Group assignment")}</label></p>
          <label htmlFor="ai">{t("التعليمات", "Instructions")}</label><textarea id="ai" rows={3} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} />
          <p><button className="primary">{t("نشر التكليف", "Publish assignment")}</button></p>
        </form>
      )}
      {list.length === 0 && <div className="card">{t("لا توجد تكليفات", "No assignments")}</div>}
      {list.map((a) => (
        <div className="card" key={a.id}>
          <div className="row"><h3 style={{ margin: 0 }}>{a.title}</h3><span className="spacer" /><span>{t("الدرجة", "Points")}: {a.maxPoints}</span><span>{t("الموعد", "Due")}: {fmt(a.dueAt, c.locale)}</span>
            <button onClick={() => (open === a.id ? setOpen(null) : show(a))}>{open === a.id ? t("إغلاق", "Close") : t("فتح", "Open")}</button></div>
          {c.role === "student" && a.mySubmission && <p>{a.mySubmission.graded ? t(`الدرجة: ${a.mySubmission.score}`, `Grade: ${a.mySubmission.score}`) : t("تم التسليم", "Submitted")}{a.mySubmission.late ? ` (${t("متأخر", "late")})` : ""}</p>}
          {isStaff(c.role) && <p>{t(`التسليمات: ${a.submissionCount ?? 0}`, `Submissions: ${a.submissionCount ?? 0}`)}</p>}
          {open === a.id && <p style={{ whiteSpace: "pre-wrap" }}>{a.instructions}</p>}
          {open === a.id && editor && <RubricEditor c={c} assignmentId={a.id} />}

          {open === a.id && c.role === "student" && mine && (<>
            {mine.submissions.map((s: any) => <div key={s.id} style={{ borderTop: "1px solid var(--border)", padding: "8px 0" }}>
              <b>{t(`المحاولة ${s.attempt}`, `Attempt ${s.attempt}`)}</b> {fmt(s.submittedAt, c.locale)}{s.late ? ` (${t("متأخر", "late")})` : ""}
              <p style={{ whiteSpace: "pre-wrap" }}>{s.text}</p>
              {s.score !== undefined && <p><b>{t("الدرجة", "Grade")}: {s.score}</b> {s.feedback}</p>}
              {s.score !== undefined && <RubricResult c={c} assignmentId={a.id} scores={s.rubricScores ?? null} audioId={s.feedbackAudioId ?? null} />}</div>)}
            {(mine.submissions.length === 0 || a.allowResubmit) && (
              <form onSubmit={(e) => { e.preventDefault(); void submit(a); }}>
                {a.submissionType !== "file" && <><label htmlFor="st">{t("إجابتك", "Your answer")}</label><textarea id="st" rows={4} value={sub.text} onChange={(e) => setSub({ text: e.target.value })} /></>}
                {a.submissionType !== "text" && <><label htmlFor="sf">{t("الملفات", "Files")}</label><input id="sf" type="file" multiple onChange={(e) => setFiles([...(e.target.files ?? [])])} /></>}
                <p><button className="primary">{mine.submissions.length ? t("إعادة التسليم", "Resubmit") : t("تسليم", "Submit")}</button></p>
              </form>)}
          </>)}

          {open === a.id && isStaff(c.role) && subs && (<p><button onClick={() => api(`/courses/assignments/${a.id}/similarity`, { locale: c.locale }).then(setSim).catch((x) => c.setErr(x.message))}>{t("فحص التشابه بين التسليمات", "Check similarity between submissions")}</button> <HelpTip>{t("إشارة للمراجعة فقط وليست حكمًا. تُقارن النصوص المكتوبة داخل هذا التكليف. الإجابات القصيرة أو المتوقعة تتشابه طبيعيًا.", "A review signal, not a verdict. Compares typed text within this assignment. Short or predictable answers naturally look alike.")}</HelpTip></p>)}
          {open === a.id && sim && isStaff(c.role) && (
            <ul>{sim.items.filter((i) => i.flagged).map((i) => <li key={i.submissionId}>{i.student.name}: {i.percent}%{i.similarTo ? ` ${t("مع", "with")} ${i.similarTo.name}` : ""}</li>)}
              {sim.items.every((i) => !i.flagged) && <li>{t(`لا توجد تسليمات تتجاوز ${sim.threshold}%`, `No submissions above ${sim.threshold}%`)}</li>}</ul>)}
          {open === a.id && isStaff(c.role) && subs && (
            <div className="table-wrap"><table><thead><tr><th>{t("الطالب", "Student")}</th><th>{t("التسليم", "Submission")}</th><th>{t("الدرجة", "Grade")}</th><th /></tr></thead><tbody>
              {subs.submissions.map((s) => {
                const g = grade[s.id] ?? { score: s.score ?? "", feedback: s.feedback ?? "" };
                return (<Fragment key={s.id}><tr><td>{s.student.name}{s.late ? ` (${t("متأخر", "late")})` : ""}</td>
                  <td><div style={{ whiteSpace: "pre-wrap" }}>{s.text}</div>{s.fileIds.map((id) => <div key={id}><button onClick={() => openFile(id, c.locale).catch((x) => c.setErr(x.message))}>{t("ملف", "File")}</button></div>)}</td>
                  <td><div className="row"><input aria-label={t("الدرجة", "Grade")} style={{ width: 80 }} inputMode="decimal" value={g.score} onChange={(e) => setGrade({ ...grade, [s.id]: { ...g, score: e.target.value } })} />
                    <input aria-label={t("تعليق", "Feedback")} placeholder={t("تعليق", "Feedback")} value={g.feedback} onChange={(e) => setGrade({ ...grade, [s.id]: { ...g, feedback: e.target.value } })} /></div></td>
                  <td><button className="primary" onClick={() => run(async () => { await api(`/courses/submissions/${s.id}/grade`, { body: { score: Number(g.score), feedback: g.feedback || undefined, returnToStudent: true }, locale: c.locale }); c.setOk(t("تم التصحيح والتسليم للطالب", "Graded and returned")); await show(a); })}>{t("تصحيح وتسليم", "Grade and return")}</button></td></tr>
                  <tr><td colSpan={4}><details><summary>{t("تصحيح بالرُبريك وتعليق صوتي", "Grade with rubric and voice feedback")}</summary><RubricGrader c={c} assignmentId={a.id} submissionId={s.id} onDone={() => show(a)} /></details></td></tr></Fragment>);
              })}
              {subs.missing.map((m) => <tr key={m.id}><td>{m.name}</td><td colSpan={3}>{t("لم يسلّم", "Not submitted")}</td></tr>)}
            </tbody></table></div>
          )}
        </div>
      ))}
    </>
  );
}
