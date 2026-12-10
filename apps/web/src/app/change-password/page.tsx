"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { setSession } from "@/lib/session";
import { useUserSession } from "@/lib/useUserSession";

// كل حساب جديد بيعدّي هنا الأول (كلمة المرور المؤقتة تُستخدم مرة واحدة)، وبعدها بيروح لصفحته حسب نوعه
export default function ChangePassword() {
  const { t } = usePrefs();
  const router = useRouter();
  const { ready, locale } = useUserSession({ allowMustChange: true });
  const [f, setF] = useState({ current: "", next: "" });
  const [err, setErr] = useState<string | null>(null);
  if (!ready) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    try {
      const r = await api("/auth/change-password", { body: f, locale });
      setSession({ kind: "user", token: r.accessToken });
      const me = await api("/auth/me", { locale, token: r.accessToken });
      router.replace(["guardian", "student"].includes(me.kind) ? "/home" : "/admin");
    } catch (x: any) { setErr(x.message); }
  }
  return (
    <>
      <TopBar title={t("تغيير كلمة المرور", "Change password")} />
      <main className="container">
        <form className="card" onSubmit={submit} style={{ maxWidth: 440, margin: "0 auto" }}>
          <h2>{t("تغيير كلمة المرور", "Change password")} <HelpTip>{t("كلمة المرور المؤقتة تُستخدم مرة واحدة. اختر كلمة من 10 أحرف على الأقل.", "The temporary password is single use. Choose one with at least 10 characters.")}</HelpTip></h2>
          <label htmlFor="cpc">{t("كلمة المرور الحالية", "Current password")}</label>
          <input id="cpc" type="password" required value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} autoComplete="current-password" />
          <label htmlFor="cpn">{t("كلمة المرور الجديدة", "New password")}</label>
          <input id="cpn" type="password" required minLength={10} value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} autoComplete="new-password" />
          <Msg err={err} />
          <p><button className="primary">{t("حفظ", "Save")}</button></p>
        </form>
      </main>
    </>
  );
}
