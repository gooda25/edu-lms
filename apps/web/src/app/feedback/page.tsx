"use client";
import { useState } from "react";
import { HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { useUserSession } from "@/lib/useUserSession";

// اقتراح أو مشكلة لمالك المنصة. نص ونوع بس، وبحد في الساعة.
export default function Feedback() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const [kind, setKind] = useState("suggestion");
  const [message, setMessage] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  if (!ready || !me) return null;
  return (
    <>
      <TopBar title={t("اقتراح أو مشكلة", "Suggestion or problem")} />
      <main className="container">
        <Msg err={err} ok={ok} />
        <form className="card" onSubmit={async (e) => { e.preventDefault(); setErr(null); setOk(null); try { await api("/me/feedback", { body: { kind, message }, locale }); setMessage(""); setOk(t("شكرًا، وصلت رسالتك", "Thank you, your message was sent")); } catch (x: any) { setErr(x.message); } }}>
          <h3>{t("أرسل لنا", "Send us")} <HelpTip>{t("لا تكتب كلمات مرور أو بيانات شخصية. نقرأ الرسائل لتحسين المنصة.", "Do not write passwords or personal data. We read messages to improve the platform.")}</HelpTip></h3>
          <label htmlFor="fk">{t("النوع", "Type")}</label>
          <select id="fk" value={kind} onChange={(e) => setKind(e.target.value)}><option value="suggestion">{t("اقتراح", "Suggestion")}</option><option value="problem">{t("مشكلة", "Problem")}</option></select>
          <label htmlFor="fm">{t("الرسالة", "Message")}</label>
          <textarea id="fm" required minLength={5} maxLength={1500} rows={5} value={message} onChange={(e) => setMessage(e.target.value)} />
          <p><button className="primary">{t("إرسال", "Send")}</button></p>
        </form>
      </main>
    </>
  );
}
