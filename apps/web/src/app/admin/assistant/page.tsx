"use client";
import { useEffect, useState } from "react";
import { AdminNav, HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { useUserSession } from "@/lib/useUserSession";

type Turn = { q: string; a: string };

// مساعد الإدارة: أسئلة عن بيانات المؤسسة. الأرقام من قاعدة البيانات مش من النموذج، وأي سؤال برّه القايمة بيتقال فيه «مش عارف».
export default function Assistant() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const [status, setStatus] = useState<{ enabled: boolean; configured: boolean } | null>(null);
  const [sugg, setSugg] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    api("/admin/assistant/status", { locale }).then(setStatus).catch((x) => setErr(x.message));
    api("/admin/assistant/suggestions", { locale }).then((r) => setSugg(r.items)).catch(() => undefined);
  }, [ready, locale]);
  if (!ready || !me) return null;

  const ask = async (text: string) => {
    if (!text.trim() || busy) return;
    setErr(null); setBusy(true);
    try { const r = await api("/admin/assistant/ask", { body: { question: text }, locale }); setTurns((x) => [...x, { q: text, a: r.answer }]); setQ(""); } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <>
      <TopBar title={t("المساعد الذكي", "AI assistant")} />
      <main className="container">
        <AdminNav permissions={me.permissions} />
        <Msg err={err} />
        {status && !status.enabled && <div className="card">{t("المساعد الذكي غير مفعّل لهذه المؤسسة. يفعّله مدير المؤسسة من الإعدادات.", "The AI assistant is not enabled for this organization. An org admin can enable it in Settings.")}</div>}
        {status?.enabled && (<>
          <form className="card" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
            <h3>{t("اسأل عن بيانات مؤسستك", "Ask about your organization")} <HelpTip>{t("يجيب عن أسئلة محددة بأرقام حقيقية من قاعدة البيانات، ولا يخمّن. إن لم يفهم السؤال يقول ذلك ويعرض ما يستطيع الإجابة عنه. له حد يومي.", "Answers specific questions with real numbers from your data and never guesses. If it does not understand it says so and lists what it can answer. A daily limit applies.")}</HelpTip></h3>
            <label htmlFor="as-q">{t("سؤالك", "Your question")}</label>
            <input id="as-q" maxLength={500} value={q} onChange={(e) => setQ(e.target.value)} />
            <p><button className="primary" disabled={busy || q.trim().length < 2}>{busy ? t("جارٍ البحث", "Working") : t("اسأل", "Ask")}</button></p>
            <div className="row" role="group" aria-label={t("أسئلة مقترحة", "Suggested questions")}>{sugg.map((s) => <button type="button" key={s} onClick={() => { setQ(s); void ask(s); }}>{s}</button>)}</div>
          </form>
          {turns.map((x, i) => <article className="card" key={i}><p><b>{x.q}</b></p><p style={{ whiteSpace: "pre-wrap" }} role="status">{x.a}</p></article>)}
        </>)}
      </main>
    </>
  );
}
