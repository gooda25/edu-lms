"use client";
import { useState, type ReactNode } from "react";
import { usePrefs } from "@/lib/prefs";
import { api } from "@/lib/api";
import { getSession, setSession } from "@/lib/session";
import { useSession } from "@/lib/useSession";

export function TopBar({ title }: { title: string }) {
  const { locale, setLocale, theme, setTheme, t } = usePrefs();
  const session = useSession();
  return (
    <header className="topbar">
      <span className="badge">LMS</span>
      <strong>{title}</strong>
      <span className="spacer" />
      <button onClick={() => setLocale(locale === "ar" ? "en" : "ar")} aria-label={t("تبديل اللغة", "Switch language")}>{locale === "ar" ? "EN" : "عربي"}</button>
      <button onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-label={t("تبديل المظهر", "Switch theme")}>{theme === "light" ? t("ليلي", "Dark") : t("فاتح", "Light")}</button>
      {session && <button onClick={async () => {
        const path = getSession()?.kind === "owner" ? "/owner/panel/logout" : "/auth/logout";
        try { await api(path, { method: "POST", body: {} }); } catch { /* الخروج المحلي يكمل حتى لو الطلب فشل */ }
        setSession(null);
      }}>{t("خروج", "Sign out")}</button>}
    </header>
  );
}

// الشرح الطويل بيتحط هنا مش جوه الصفحة
export function HelpTip({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { t } = usePrefs();
  return (
    <span className="help">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}>❓ {t("مساعدة", "Help")}</button>
      {open && <div className="tip" role="note">{children}</div>}
    </span>
  );
}

export function Msg({ ok, err }: { ok?: string | null; err?: string | null }) {
  return <>{err && <div className="msg-err" role="alert">{err}</div>}{ok && <div className="msg-ok" role="status">{ok}</div>}</>;
}
