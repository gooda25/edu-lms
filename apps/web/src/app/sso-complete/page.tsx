"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { setSession } from "@/lib/session";

// آخر خطوة في الدخول الموحد: التذكرة (لمرة واحدة، 60 ثانية) بتتبدّل بجلسة من نفس الموقع
export default function SsoComplete() {
  const { t, locale } = usePrefs();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const ticket = new URLSearchParams(window.location.search).get("ticket");
    window.history.replaceState(null, "", "/sso-complete");
    if (!ticket) { router.replace("/login"); return; }
    api("/auth/sso/exchange", { body: { ticket }, locale }).then((r) => { setSession({ kind: "user", token: r.accessToken }); router.replace("/home"); }).catch((x) => setErr(x.message));
  }, [router, locale]);
  return (<><TopBar title={t("تسجيل الدخول", "Sign in")} /><main className="container"><div className="card" style={{ maxWidth: 440, margin: "0 auto" }}>{err ? <Msg err={err} /> : <p>{t("جارٍ تسجيل الدخول", "Signing you in")}</p>}</div></main></>);
}
