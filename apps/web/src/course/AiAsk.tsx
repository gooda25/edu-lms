"use client";
import { useEffect, useState } from "react";
import { HelpTip } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import type { Ctx } from "./shared";

// سؤال الطالب للمساعد: من محتوى المقرر فقط، وبيختفي لو المدرسة مافعّلتهوش
export default function AiAsk({ c }: { c: Ctx }) {
  const { t } = usePrefs();
  const [on, setOn] = useState(false);
  const [q, setQ] = useState("");
  const [a, setA] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api(`/courses/${c.sectionId}/ai/status`, { locale: c.locale }).then((r) => setOn(!!r.enabled)).catch(() => setOn(false)); }, [c.sectionId, c.locale]);
  if (!on || c.role !== "student") return null;
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); c.setErr(null); setBusy(true); setA(null);
    try { setA((await api(`/courses/${c.sectionId}/ai/ask`, { body: { question: q }, locale: c.locale })).answer); } catch (x: any) { c.setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <form className="card" onSubmit={send}>
      <h3>{t("اسأل المساعد", "Ask the assistant")} <HelpTip>{t("يجيب من محتوى هذا المقرر فقط، ولا يحل الواجبات والاختبارات، ولا يعمل أثناء الاختبار. له حد يومي. قد يخطئ، فراجع إجابته مع معلمك.", "Answers from this course content only, does not solve assignments or quizzes, and is off during a quiz. Daily limit applies. It can be wrong, so check with your teacher.")}</HelpTip></h3>
      <label htmlFor="aq">{t("سؤالك", "Your question")}</label>
      <textarea id="aq" rows={2} required minLength={2} maxLength={1000} value={q} onChange={(e) => setQ(e.target.value)} />
      <p><button className="primary" disabled={busy}>{busy ? t("جارٍ الإجابة", "Answering") : t("اسأل", "Ask")}</button></p>
      {a && <p role="status" style={{ whiteSpace: "pre-wrap" }}>{a}</p>}
    </form>
  );
}
