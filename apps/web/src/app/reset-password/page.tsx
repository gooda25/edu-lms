"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";

// الرابط من البريد: ?org=CODE&token=... . التوكن بيتشال من شريط العنوان بعد القراءة.
export default function Reset() {
  const { t, locale } = usePrefs();
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    setToken(p.get("token") ?? "");
    window.history.replaceState(null, "", "/reset-password");
  }, []);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    try { await api("/auth/reset", { body: { token, password }, locale }); setDone(true); } catch (x: any) { setErr(x.message); }
  }
  return (
    <>
      <TopBar title={t("كلمة مرور جديدة", "New password")} />
      <main className="container">
        <form className="card" onSubmit={submit} style={{ maxWidth: 440, margin: "0 auto" }}>
          <h2>{t("تعيين كلمة مرور جديدة", "Set a new password")}</h2>
          {done ? <div className="msg-ok" role="status">{t("تم تغيير كلمة المرور. يمكنك تسجيل الدخول.", "Password changed. You can sign in.")}</div> : !token ? <div className="msg-err" role="alert">{t("الرابط غير صالح", "Invalid link")}</div> : (<>
            <label htmlFor="p">{t("كلمة المرور الجديدة (10 أحرف على الأقل)", "New password (at least 10 characters)")}</label>
            <input id="p" type="password" required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
            <Msg err={err} /><p><button className="primary">{t("حفظ", "Save")}</button></p></>)}
          <p><Link href="/login">{t("تسجيل الدخول", "Sign in")}</Link></p>
        </form>
      </main>
    </>
  );
}
