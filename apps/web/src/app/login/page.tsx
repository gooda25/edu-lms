"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { setSession } from "@/lib/session";

export default function Login() {
  const { t, locale } = usePrefs();
  const router = useRouter();
  const [f, setF] = useState({ orgId: "", email: "", password: "", totp: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null); setBusy(true);
    try {
      const r = await api("/auth/login", { body: { ...f, totp: f.totp || undefined }, locale });
      setSession({ kind: "user", token: r.accessToken });
      router.push(r.mustChangePassword ? "/change-password" : (await api("/auth/me", { locale }).then((m) => (["guardian", "student"].includes(m.kind) ? "/home" : m.kind === "teacher" ? "/courses" : "/admin")).catch(() => "/admin")));
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }

  return (
    <>
      <TopBar title={t("تسجيل الدخول", "Sign in")} />
      <main className="container">
        <form className="card" onSubmit={submit} style={{ maxWidth: 440, margin: "0 auto" }}>
          <h2>{t("دخول المؤسسة", "Institution sign in")} <HelpTip>{t("كود المؤسسة من 8 حروف، تستلمه من إدارة المنصة مع بيانات الدخول.", "The 8-character institution code comes with your sign-in details.")}</HelpTip></h2>
          <label htmlFor="org">{t("كود المؤسسة", "Institution code")}</label>
          <input id="org" required value={f.orgId} onChange={(e) => setF({ ...f, orgId: e.target.value })} autoComplete="organization" maxLength={36} dir="ltr" />
          <label htmlFor="em">{t("البريد الإلكتروني", "Email")}</label>
          <input id="em" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="username" />
          <label htmlFor="pw">{t("كلمة المرور", "Password")}</label>
          <input id="pw" type="password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="current-password" />
          <label htmlFor="otp">{t("رمز التحقق (إن وجد)", "2FA code (if enabled)")}</label>
          <input id="otp" inputMode="numeric" value={f.totp} onChange={(e) => setF({ ...f, totp: e.target.value })} autoComplete="one-time-code" />
          <Msg err={err} />
          <p><button className="primary" disabled={busy}>{t("دخول", "Sign in")}</button> <Link href="/forgot-password">{t("نسيت كلمة المرور؟", "Forgot password?")}</Link></p>
        </form>
      </main>
    </>
  );
}
