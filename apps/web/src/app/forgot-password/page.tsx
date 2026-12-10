"use client";
import Link from "next/link";
import { useState } from "react";
import { HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";

export default function Forgot() {
  const { t, locale } = usePrefs();
  const [f, setF] = useState({ orgId: "", email: "" });
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    try { await api("/auth/forgot", { body: f, locale }); setDone(true); } catch (x: any) { setErr(x.message); }
  }
  return (
    <>
      <TopBar title={t("استعادة كلمة المرور", "Reset password")} />
      <main className="container">
        <form className="card" onSubmit={submit} style={{ maxWidth: 440, margin: "0 auto" }}>
          <h2>{t("نسيت كلمة المرور", "Forgot password")} <HelpTip>{t("سنرسل رابطًا إلى بريدك الإلكتروني إن كان الحساب موجودًا. الرابط صالح لمدة ساعة.", "We will email a link if the account exists. It is valid for one hour.")}</HelpTip></h2>
          {done ? <div className="msg-ok" role="status">{t("إن كان الحساب موجودًا فقد أُرسل الرابط إلى بريده.", "If the account exists, a link was sent to its email.")}</div> : (<>
            <label htmlFor="o">{t("كود المؤسسة", "Institution code")}</label>
            <input id="o" required dir="ltr" value={f.orgId} onChange={(e) => setF({ ...f, orgId: e.target.value })} />
            <label htmlFor="e">{t("البريد الإلكتروني", "Email")}</label>
            <input id="e" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            <Msg err={err} /><p><button className="primary">{t("إرسال الرابط", "Send link")}</button></p></>)}
          <p><Link href="/login">{t("العودة لتسجيل الدخول", "Back to sign in")}</Link></p>
        </form>
      </main>
    </>
  );
}
