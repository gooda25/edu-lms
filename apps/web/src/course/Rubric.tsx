"use client";
import { useEffect, useRef, useState } from "react";
import { HelpTip } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { uploadChunked } from "@/lib/upload";
import { type Ctx, FileView } from "./shared";

export type Criterion = { id: string; title: string; description?: string; levels: { label: string; points: number; description?: string }[] };
type Sel = { criterionId: string; levelIndex: number; comment?: string; points?: number };
const total = (cs: Criterion[]) => cs.reduce((a, c) => a + Math.max(...c.levels.map((l) => l.points)), 0);

// بناء الرُبريك: كل معيار باسمه، ومستوياته سطر لكل مستوى بصيغة «الاسم: النقاط»
export function RubricEditor({ c, assignmentId }: { c: Ctx; assignmentId: string }) {
  const { t } = usePrefs();
  const [cs, setCs] = useState<{ id?: string; title: string; levels: string }[]>([]);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<Criterion[]>([]);
  useEffect(() => { api(`/courses/assignments/${assignmentId}/rubric`, { locale: c.locale }).then((r) => { setSaved(r.criteria); setCs(r.criteria.map((x: Criterion) => ({ id: x.id, title: x.title, levels: x.levels.map((l) => `${l.label}: ${l.points}`).join("\n") }))); }).catch(() => {}); }, [assignmentId, c.locale]);
  const parse = () => cs.map((x) => ({ id: x.id, title: x.title.trim(), levels: x.levels.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.lastIndexOf(":"); return { label: l.slice(0, i).trim(), points: Number(l.slice(i + 1).trim()) }; }) }));
  async function save() {
    c.setErr(null);
    const body = parse();
    if (body.some((x) => !x.title || x.levels.length < 2 || x.levels.some((l) => !l.label || Number.isNaN(l.points)))) return c.setErr(t("كل معيار يحتاج اسمًا ومستويين على الأقل بصيغة «الاسم: النقاط»", "Each criterion needs a name and at least two levels as “name: points”"));
    try { const r = await api(`/courses/assignments/${assignmentId}/rubric`, { method: "PUT", body: { criteria: body }, locale: c.locale }); setSaved(r.criteria); c.setOk(t("تم حفظ الرُبريك", "Rubric saved")); setOpen(false); } catch (x: any) { c.setErr(x.message); }
  }
  return (
    <div style={{ marginTop: 8 }}>
      <div className="row"><b>{t("الرُبريك", "Rubric")}</b> {saved.length > 0 && <span>({saved.length} {t("معايير", "criteria")}, {total(saved)} {t("نقطة", "pts")})</span>}
        <HelpTip>{t("معايير تصحيح بمستويات. المعلم يختار مستوى لكل معيار فتُحسب الدرجة تلقائيًا وتُحوَّل إلى الدرجة الكاملة للتكليف. لا يمكن تعديل الرُبريك بعد بدء التصحيح به.", "Grading criteria with levels. The grader picks a level per criterion and the score is computed and scaled to the assignment's total. A rubric cannot be changed once grading has started with it.")}</HelpTip>
        <button type="button" onClick={() => setOpen(!open)}>{open ? t("إغلاق", "Close") : saved.length ? t("تعديل", "Edit") : t("إنشاء رُبريك", "Create rubric")}</button></div>
      {open && (<div className="card">
        {cs.map((x, i) => (
          <fieldset key={i} style={{ border: "1px solid var(--border)", borderRadius: 8, margin: "8px 0" }}>
            <legend>{t("معيار", "Criterion")} {i + 1}</legend>
            <label htmlFor={`rt${i}`}>{t("اسم المعيار", "Criterion name")}</label><input id={`rt${i}`} value={x.title} onChange={(e) => setCs(cs.map((y, k) => (k === i ? { ...y, title: e.target.value } : y)))} />
            <label htmlFor={`rl${i}`}>{t("المستويات (سطر لكل مستوى، مثال: ممتاز: 4)", "Levels (one per line, e.g. Excellent: 4)")}</label>
            <textarea id={`rl${i}`} rows={3} value={x.levels} onChange={(e) => setCs(cs.map((y, k) => (k === i ? { ...y, levels: e.target.value } : y)))} />
            <button type="button" onClick={() => setCs(cs.filter((_, k) => k !== i))}>{t("حذف المعيار", "Remove criterion")}</button>
          </fieldset>))}
        <p><button type="button" onClick={() => setCs([...cs, { title: "", levels: "ممتاز: 4\nجيد: 3\nضعيف: 1" }])}>{t("إضافة معيار", "Add criterion")}</button> <button type="button" className="primary" onClick={save}>{t("حفظ الرُبريك", "Save rubric")}</button></p>
      </div>)}
    </div>
  );
}

// تسجيل أو رفع تعليق صوتي. بيرجّع معرّف الملف بعد الفحص في السيرفر.
export function AudioFeedback({ c, onFile }: { c: Ctx; onFile: (id: string | null) => void }) {
  const { t } = usePrefs();
  const [rec, setRec] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const mr = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  async function send(file: File) {
    setBusy(true); c.setErr(null);
    try { onFile(await uploadChunked(file, c.sectionId, "feedback")); setDone(true); } catch (x: any) { c.setErr(x.message); onFile(null); } finally { setBusy(false); }
  }
  async function start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream); chunks.current = [];
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => { stream.getTracks().forEach((x) => x.stop()); const type = r.mimeType || "audio/webm"; void send(new File([new Blob(chunks.current, { type })], `feedback.${type.includes("mp4") ? "mp4" : type.includes("ogg") ? "ogg" : "webm"}`, { type })); };
      r.start(); mr.current = r; setRec(true); setDone(false);
    } catch { c.setErr(t("تعذّر الوصول للميكروفون. يمكنك رفع ملف صوتي بدلًا من ذلك.", "Could not access the microphone. You can upload an audio file instead.")); }
  }
  return (
    <div className="row">
      {!rec ? <button type="button" onClick={start} disabled={busy}>{t("تسجيل تعليق صوتي", "Record voice feedback")}</button> : <button type="button" className="danger" onClick={() => { mr.current?.stop(); setRec(false); }}>{t("إيقاف التسجيل", "Stop recording")}</button>}
      <label style={{ margin: 0 }}>{t("أو ملف صوتي", "or an audio file")} <input type="file" accept="audio/*" style={{ width: "auto" }} onChange={(e) => e.target.files?.[0] && send(e.target.files[0])} disabled={busy || rec} /></label>
      {busy && <span role="status">{t("جارٍ الرفع", "Uploading")}</span>}{done && <span role="status">{t("تم إرفاق التعليق الصوتي", "Voice feedback attached")}</span>}
    </div>
  );
}

// تصحيح تسليم بالرُبريك + تعليق صوتي اختياري
export function RubricGrader({ c, assignmentId, submissionId, onDone }: { c: Ctx; assignmentId: string; submissionId: string; onDone: () => void }) {
  const { t } = usePrefs();
  const [cs, setCs] = useState<Criterion[] | null>(null);
  const [pick, setPick] = useState<Record<string, number>>({});
  const [note, setNote] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState("");
  const [audio, setAudio] = useState<string | null>(null);
  useEffect(() => { api(`/courses/assignments/${assignmentId}/rubric`, { locale: c.locale }).then((r) => setCs(r.criteria)).catch(() => setCs([])); }, [assignmentId, c.locale]);
  if (!cs?.length) return null;
  const pts = cs.reduce((a, x) => a + (pick[x.id] !== undefined ? x.levels[pick[x.id]!]!.points : 0), 0);
  const ready = cs.every((x) => pick[x.id] !== undefined);
  async function submit() {
    c.setErr(null);
    try {
      await api(`/courses/submissions/${submissionId}/grade`, { body: { rubric: cs!.map((x) => ({ criterionId: x.id, levelIndex: pick[x.id], comment: note[x.id] || undefined })), feedback: feedback || undefined, audioFileId: audio ?? undefined, returnToStudent: true }, locale: c.locale });
      c.setOk(t("تم التصحيح بالرُبريك وتسليمه للطالب", "Graded with the rubric and returned")); onDone();
    } catch (x: any) { c.setErr(x.message); }
  }
  return (
    <div className="card">
      {cs.map((x) => (
        <fieldset key={x.id} style={{ border: "1px solid var(--border)", borderRadius: 8, margin: "8px 0" }}>
          <legend>{x.title}</legend>
          {x.description && <p>{x.description}</p>}
          <div className="row">{x.levels.map((l, i) => <label key={i} style={{ display: "flex", gap: 4, alignItems: "center", color: "var(--text)" }}><input type="radio" style={{ width: "auto" }} name={`${submissionId}-${x.id}`} checked={pick[x.id] === i} onChange={() => setPick({ ...pick, [x.id]: i })} />{l.label} ({l.points})</label>)}</div>
          <input aria-label={`${t("تعليق على", "Comment on")} ${x.title}`} placeholder={t("تعليق (اختياري)", "Comment (optional)")} value={note[x.id] ?? ""} onChange={(e) => setNote({ ...note, [x.id]: e.target.value })} />
        </fieldset>))}
      <label htmlFor={`fb-${submissionId}`}>{t("تعليق عام", "General feedback")}</label><textarea id={`fb-${submissionId}`} rows={2} value={feedback} onChange={(e) => setFeedback(e.target.value)} />
      <AudioFeedback c={c} onFile={setAudio} />
      <p>{t("المجموع", "Total")}: <b>{pts}</b> / {total(cs)} <button type="button" className="primary" disabled={!ready} onClick={submit}>{t("تصحيح وتسليم بالرُبريك", "Grade with rubric and return")}</button></p>
    </div>
  );
}

// ما يشوفه الطالب بعد التسليم: مستوى كل معيار وتعليقه، والتعليق الصوتي
export function RubricResult({ c, assignmentId, scores, audioId }: { c: Ctx; assignmentId: string; scores: Sel[] | null; audioId: string | null }) {
  const { t } = usePrefs();
  const [cs, setCs] = useState<Criterion[]>([]);
  useEffect(() => { if (scores) api(`/courses/assignments/${assignmentId}/rubric`, { locale: c.locale }).then((r) => setCs(r.criteria)).catch(() => {}); }, [assignmentId, c.locale, scores]);
  if (!scores && !audioId) return null;
  return (
    <div>
      {scores && cs.length > 0 && <div className="table-wrap"><table><thead><tr><th>{t("المعيار", "Criterion")}</th><th>{t("المستوى", "Level")}</th><th>{t("النقاط", "Points")}</th><th>{t("تعليق", "Comment")}</th></tr></thead>
        <tbody>{cs.map((x) => { const s = scores.find((y) => y.criterionId === x.id); return <tr key={x.id}><td>{x.title}</td><td>{s ? x.levels[s.levelIndex]?.label : "-"}</td><td>{s?.points ?? "-"}</td><td>{s?.comment ?? ""}</td></tr>; })}</tbody></table></div>}
      {audioId && <p><FileView fileId={audioId} kind="audio" locale={c.locale} /></p>}
    </div>
  );
}
