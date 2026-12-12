"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { usePrefs } from "@/lib/prefs";
import { api } from "@/lib/api";
import { getSession, setSession } from "@/lib/session";
import { useSession } from "@/lib/useSession";

export function TopBar({ title }: { title: string }) {
  const { locale, setLocale, theme, setTheme, t } = usePrefs();
  const session = useSession();
  const [unread, setUnread] = useState(0);
  const pathname = usePathname();
  // عدّاد الرسائل غير المقروءة (للمستخدم بس): تحديث كل دقيقة
  useEffect(() => {
    // قبل تغيير كلمة المرور المؤقتة السيرفر بيرفض أي طلب تاني، فمفيش داعي نسأل
    if (session?.kind !== "user" || ["/change-password", "/login"].includes(pathname)) return;
    let on = true;
    const tick = () => api("/me/notifications?take=1&unread=1", { locale }).then((r) => on && setUnread(r.unread)).catch(() => {});
    tick(); const id = setInterval(tick, 60000);
    // صفحة الإشعارات بتبلّغ بعد أي تعليم كمقروء، فالعدّاد يتحدّث فورًا
    window.addEventListener("lms:notifications-changed", tick);
    return () => { on = false; clearInterval(id); window.removeEventListener("lms:notifications-changed", tick); };
  }, [session, locale, pathname]);
  return (
    <header className="topbar">
      <span className="badge">LMS</span>
      <strong>{title}</strong>
      <span className="spacer" />
      {session?.kind === "user" && pathname !== "/login" && <><Link href="/magazine"><button>{t("المجلة", "Magazine")}</button></Link><Link href="/lost-found"><button>{t("المفقودات", "Lost and found")}</button></Link><Link href="/feedback"><button>{t("ملاحظات", "Feedback")}</button></Link></>}
      {session?.kind === "user" && <Link href="/notifications"><button aria-label={unread > 0 ? `${unread} ${t("إشعارات غير مقروءة", "unread notifications")}` : t("الإشعارات", "Notifications")}>🔔{unread > 0 ? ` ${unread}` : ""}</button></Link>}
      <button onClick={() => setLocale(locale === "ar" ? "en" : "ar")} aria-label={`${locale === "ar" ? "EN" : "عربي"} (${t("تبديل اللغة", "Switch language")})`}>{locale === "ar" ? "EN" : "عربي"}</button>
      <button onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-label={`${theme === "light" ? t("ليلي", "Dark") : t("فاتح", "Light")} (${t("تبديل المظهر", "Switch theme")})`}>{theme === "light" ? t("ليلي", "Dark") : t("فاتح", "Light")}</button>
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

const NAV: [string, string, string, string][] = [
  ["/admin", "الإدارة", "Admin", "user.view"],
  ["/admin/students", "الطلاب", "Students", "student.view"],
  ["/admin/academic", "الهيكل الأكاديمي", "Academic", "academic.view"],
  ["/admin/university", "الجامعة: التقديرات والانتظار", "University", "academic.view"],
  ["/admin/promotion", "الترقية السنوية", "Promotion", "student.manage"],
  ["/admin/notifications", "الإشعارات", "Notifications", "notification.view"],
  ["/admin/assistant", "المساعد الذكي", "Assistant", "student.manage"],
  ["/admin/import", "الاستيراد", "Import", "student.import"],
  ["/admin/settings", "إعدادات المؤسسة", "Settings", "org.manage"],
];

export function AdminNav({ permissions }: { permissions: string[] }) {
  const { t } = usePrefs();
  const path = usePathname();
  return (
    <nav className="tabs" aria-label={t("التنقل", "Navigation")}>
      {NAV.filter(([, , , p]) => permissions.includes(p)).map(([href, ar, en]) => (
        <Link key={href} href={href}><button aria-current={path === href ? "page" : undefined}>{t(ar, en)}</button></Link>
      ))}
    </nav>
  );
}
