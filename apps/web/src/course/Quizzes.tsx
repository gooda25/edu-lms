"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { HelpTip } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { type Ctx, fmt } from "./shared";

type Q = { id: string; title: string; timeLimitMinutes: number | null; opensAt: string | null; closesAt: string | null; maxAttempts: number; questions: number; published: boolean; state: string; attempts?: { id: string; attempt: number; status: string; score: string | null; maxScore: string | null }[]; attemptsLeft?: number };
type Attempt = { attemptId: string; deadlineAt: string | null; answers: Record<string, string>; questions: { id: string; number: number; kind: string; text: string; points: string; options: { id: string; text: string }[] }[] };

export default function Quizzes({ c }: { c: Ctx }) {
  const { t } = usePrefs();
  const [list, setList] = useState<Q[]>([]);
  const [att, setAtt] = useState<Attempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [left, setLeft] = useState<number | null>(null);
  const [result, setResult] = useState<any>(null);
  const [nq, setNq] = useState({ title: "", timeLimitMinutes: "20", maxAttempts: "1", showAnswers: "after_close" });
  const [qd, setQd] = useState({ quizId: "", kind: "mcq", text: "", options: ["", "", ""], correct: 0, points: "1" });
  const [res, setRes] = useState<any>(null);
  const editor = c.role === "editor";
  const attRef = useRef<Attempt | null>(null);
  attRef.current = att;

  const load = useCallback(async () => { try { setList((await api(`/courses/${c.sectionId}/quizzes`, { locale: c.locale })).items); } catch (x: any) { c.setErr(x.message); } }, [c]);
  useEffect(() => { void load(); }, [load]);

  const finish = useCallback(async () => {
    const a = attRef.current; if (!a) return;
    try { const r = await api(`/courses/attempts/${a.attemptId}/submit`, { body: { answers }, locale: c.locale }); setResult(r.result); setAtt(null); setLeft(null); await load(); } catch (x: any) { c.setErr(x.message); }
  }, [answers, c, load]);

  // العدّاد: بيتحسب من موعد السيرفر، وعند الصفر بيتسلّم تلقائي
  useEffect(() => {
    if (!att?.deadlineAt) return;
    const id = setInterval(() => { const s = Math.round((new Date(att.deadlineAt!).getTime() - Date.now()) / 1000); setLeft(s); if (s <= 0) { clearInterval(id); void finish(); } }, 1000);
    return () => clearInterval(id);
  }, [att, finish]);

  async function start(q: Q) {
    c.setErr(null); setResult(null);
    try { const r: Attempt = await api(`/courses/quizzes/${q.id}/start`, { method: "POST", body: {}, locale: c.locale }); setAtt(r); setAnswers(r.answers ?? {}); } catch (x: any) { c.setErr(x.message); }
  }
  // حفظ تلقائي مع كل اختيار
  async function pick(qid: string, oid: string) {
    const next = { ...answers, [qid]: oid }; setAnswers(next);
    try { await api(`/courses/attempts/${att!.attemptId}/answers`, { method: "PUT", body: { answers: { [qid]: oid } }, locale: c.locale }); } catch (x: any) { c.setErr(x.message); }
  }
  const mmss = (s: number) => `${String(Math.max(0, Math.floor(s / 60))).padStart(2, "0")}:${String(Math.max(0, s % 60)).padStart(2, "0")}`;

  if (att) return (
    <div className="card">
      <div className="row"><h3 style={{ margin: 0 }}>{t("الاختبار", "Quiz")}</h3><span className="spacer" />{left !== null && <b aria-live="polite">{t("الوقت المتبقي", "Time left")}: {mmss(left)}</b>}</div>
      {att.questions.map((q) => (
        <fieldset key={q.id} style={{ border: "1px solid var(--border)", borderRadius: 8, margin: "12px 0" }}>
          <legend>{q.number}. ({q.points})</legend><p>{q.text}</p>
          {q.options.map((o) => <label key={o.id} style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}><input type="radio" style={{ width: "auto" }} name={q.id} checked={answers[q.id] === o.id} onChange={() => pick(q.id, o.id)} />{o.text}</label>)}
        </fieldset>))}
      <p><button className="primary" onClick={() => confirm(t("تسليم الاختبار؟", "Submit the quiz?")) && finish()}>{t("تسليم الاختبار", "Submit quiz")}</button></p>
    </div>
  );

  return (
    <>
      {result && <div className="msg-ok" role="status">{t(`تم التسليم. درجتك ${result.score} من ${result.maxScore}`, `Submitted. Your score is ${result.score} of ${result.maxScore}`)}</div>}
      {editor && (<>
        <form className="card" onSubmit={(e) => { e.preventDefault(); c.setErr(null); void api(`/courses/${c.sectionId}/quizzes`, { body: { title: nq.title, timeLimitMinutes: Number(nq.timeLimitMinutes) || null, maxAttempts: Number(nq.maxAttempts), showAnswers: nq.showAnswers }, locale: c.locale }).then((r) => { setQd((d) => ({ ...d, quizId: r.id })); setNq({ ...nq, title: "" }); return load(); }).catch((x) => c.setErr(x.message)); }}>
          <h3>{t("اختبار جديد", "New quiz")} <HelpTip>{t("يُنشأ كمسودة. أضف الأسئلة ثم انشره. بعد أن يبدأ أي طالب لا تتغير الأسئلة ولا الشروط.", "Created as a draft. Add questions, then publish. Once any student starts, questions and rules no longer change.")}</HelpTip></h3>
          <div className="grid2">
            <div><label htmlFor="qt">{t("العنوان", "Title")}</label><input id="qt" required minLength={2} value={nq.title} onChange={(e) => setNq({ ...nq, title: e.target.value })} /></div>
            <div><label htmlFor="ql">{t("المدة بالدقائق", "Minutes")}</label><input id="ql" inputMode="numeric" value={nq.timeLimitMinutes} onChange={(e) => setNq({ ...nq, timeLimitMinutes: e.target.value })} /></div>
            <div><label htmlFor="qa">{t("عدد المحاولات", "Attempts")}</label><input id="qa" inputMode="numeric" value={nq.maxAttempts} onChange={(e) => setNq({ ...nq, maxAttempts: e.target.value })} /></div>
            <div><label htmlFor="qs">{t("إظهار الإجابات الصحيحة", "Show correct answers")}</label><select id="qs" value={nq.showAnswers} onChange={(e) => setNq({ ...nq, showAnswers: e.target.value })}><option value="after_submit">{t("بعد التسليم", "After submit")}</option><option value="after_close">{t("بعد الإغلاق", "After closing")}</option><option value="never">{t("أبدًا", "Never")}</option></select></div>
          </div>
          <p><button className="primary">{t("إنشاء", "Create")}</button></p>
        </form>
        {list.some((q) => !q.published) && (
          <form className="card" onSubmit={(e) => { e.preventDefault(); c.setErr(null); void api(`/courses/quizzes/${qd.quizId}/questions`, { body: qd.kind === "true_false" ? { kind: "true_false", text: qd.text, correctBool: qd.correct === 0, points: Number(qd.points) } : { kind: "mcq", text: qd.text, options: qd.options.filter(Boolean), correctIndex: qd.correct, points: Number(qd.points) }, locale: c.locale }).then(() => { setQd({ ...qd, text: "", options: ["", "", ""] }); c.setOk(t("أُضيف السؤال", "Question added")); return load(); }).catch((x) => c.setErr(x.message)); }}>
            <h3>{t("إضافة سؤال", "Add a question")}</h3>
            <div className="grid2">
              <div><label htmlFor="qq">{t("الاختبار", "Quiz")}</label><select id="qq" required value={qd.quizId} onChange={(e) => setQd({ ...qd, quizId: e.target.value })}><option value="">{t("اختر", "Choose")}</option>{list.filter((q) => !q.published).map((q) => <option key={q.id} value={q.id}>{q.title} ({q.questions})</option>)}</select></div>
              <div><label htmlFor="qk">{t("النوع", "Type")}</label><select id="qk" value={qd.kind} onChange={(e) => setQd({ ...qd, kind: e.target.value, correct: 0 })}><option value="mcq">{t("اختيار من متعدد", "Multiple choice")}</option><option value="true_false">{t("صح أو خطأ", "True or false")}</option></select></div>
              <div><label htmlFor="qp">{t("الدرجة", "Points")}</label><input id="qp" inputMode="decimal" value={qd.points} onChange={(e) => setQd({ ...qd, points: e.target.value })} /></div>
            </div>
            <label htmlFor="qx">{t("نص السؤال", "Question")}</label><textarea id="qx" rows={2} required value={qd.text} onChange={(e) => setQd({ ...qd, text: e.target.value })} />
            {qd.kind === "mcq" ? qd.options.map((o, i) => (
              <div className="row" key={i}><input type="radio" style={{ width: "auto" }} name="correct" aria-label={t("الإجابة الصحيحة", "Correct answer")} checked={qd.correct === i} onChange={() => setQd({ ...qd, correct: i })} />
                <input aria-label={`${t("الخيار", "Option")} ${i + 1}`} placeholder={`${t("الخيار", "Option")} ${i + 1}`} value={o} onChange={(e) => setQd({ ...qd, options: qd.options.map((x, k) => (k === i ? e.target.value : x)) })} style={{ flex: 1 }} /></div>))
              : <div className="row"><label><input type="radio" style={{ width: "auto" }} checked={qd.correct === 0} onChange={() => setQd({ ...qd, correct: 0 })} /> {t("الإجابة: صح", "Answer: true")}</label><label><input type="radio" style={{ width: "auto" }} checked={qd.correct === 1} onChange={() => setQd({ ...qd, correct: 1 })} /> {t("الإجابة: خطأ", "Answer: false")}</label></div>}
            {qd.kind === "mcq" && qd.options.length < 6 && <p><button type="button" onClick={() => setQd({ ...qd, options: [...qd.options, ""] })}>{t("خيار إضافي", "Add option")}</button></p>}
            <p><button className="primary">{t("إضافة السؤال", "Add question")}</button></p>
          </form>)}
      </>)}
      {list.length === 0 && <div className="card">{t("لا توجد اختبارات", "No quizzes")}</div>}
      {list.map((q) => (
        <div className="card" key={q.id}>
          <div className="row"><h3 style={{ margin: 0 }}>{q.title}</h3>{!q.published && <b>{t("(مسودة)", "(draft)")}</b>}<span className="spacer" />
            <span>{t(`${q.questions} سؤال`, `${q.questions} questions`)}</span>{q.timeLimitMinutes && <span>{t(`${q.timeLimitMinutes} دقيقة`, `${q.timeLimitMinutes} min`)}</span>}
            {editor && !q.published && <button className="primary" disabled={!q.questions} onClick={() => api(`/courses/quizzes/${q.id}`, { method: "PATCH", body: { publish: true }, locale: c.locale }).then(load).catch((x) => c.setErr(x.message))}>{t("نشر", "Publish")}</button>}
            {(c.role === "editor" || c.role === "grader") && q.published && <button onClick={() => api(`/courses/quizzes/${q.id}/results`, { locale: c.locale }).then(setRes).catch((x) => c.setErr(x.message))}>{t("النتائج", "Results")}</button>}
            {c.role === "student" && q.state === "open" && (q.attemptsLeft ?? 0) > 0 && <button className="primary" onClick={() => start(q)}>{q.attempts?.some((a) => a.status === "in_progress") ? t("متابعة", "Resume") : t("ابدأ", "Start")}</button>}</div>
          {q.closesAt && <small>{t("يغلق", "Closes")}: {fmt(q.closesAt, c.locale)}</small>}
          {c.role === "student" && q.attempts?.filter((a) => a.status !== "in_progress").map((a) => <p key={a.id}>{t(`المحاولة ${a.attempt}`, `Attempt ${a.attempt}`)}: {a.score} / {a.maxScore}</p>)}
        </div>))}
      {res && <div className="card"><h3>{res.quiz.title}</h3>{res.stats ? <p>{t(`المتوسط ${res.stats.average}، الأعلى ${res.stats.max}، الأدنى ${res.stats.min} (من ${res.quiz.maxScore})`, `Average ${res.stats.average}, high ${res.stats.max}, low ${res.stats.min} (of ${res.quiz.maxScore})`)}</p> : <p>{t("لا نتائج بعد", "No results yet")}</p>}
        <ul>{res.students.map((s: any) => <li key={s.student.id}>{s.student.name}: {s.bestScore}</li>)}</ul></div>}
    </>
  );
}
