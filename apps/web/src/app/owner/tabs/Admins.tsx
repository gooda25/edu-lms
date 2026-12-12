"use client";
import { useState } from "react";
import { HelpTip, Msg } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { useTab } from "./shared";

type A = { id: string; name: string; email: string; status: string; totpEnabled: boolean; mustChangePw: boolean; lockedUntil: string | null; org: { name: string; code: string } };

// مسؤولو المؤسسات: إعادة تعيين كلمة المرور (مؤقتة تظهر مرة واحدة)، إلغاء 2FA، إيقاف وتفعيل
export default function Admins() {
  const { t } = usePrefs();
  const [q, setQ] = useState("");
  const list = useTab<{ items: A[] }>(`/owner/panel/admins?q=${encodeURIComponent(q)}`);
  const [pw, setPw] = useState<{ email: string; value: string } | null>(null);
  const act = (a: A, path: string, body: object = {}) => list.run(async () => { const r = await api(`/owner/panel/admins/${a.id}/${path}`, { body, locale: list.locale }); if (r.temporaryPassword) { setPw({ email: a.email, value: r.temporaryPassword }); return; } return t("تم", "Done"); });
  return (
    <>
      <Msg err={list.err} ok={list.ok} />
      {pw && <div className="msg-ok" role="status">{t(`كلمة المرور المؤقتة لـ${pw.email} (تظهر مرة واحدة): `, `Temporary password for ${pw.email} (shown once): `)}<bdi dir="ltr">{pw.value}</bdi> <button onClick={() => setPw(null)}>{t("إخفاء", "Hide")}</button></div>}
      <p><label htmlFor="aq">{t("بحث بالاسم أو البريد أو المؤسسة", "Search by name, email or organization")}</label> <input id="aq" value={q} onChange={(e) => setQ(e.target.value)} /> <HelpTip>{t("مسؤولو المؤسسات فقط. إعادة التعيين تقفل كل جلساته وتجبره على تغيير كلمة المرور عند الدخول.", "Organization admins only. A reset closes all their sessions and forces a password change on next sign-in.")}</HelpTip></p>
      <div className="card table-wrap"><table>
        <caption className="sr-only">{t("مسؤولو المؤسسات", "Organization admins")}</caption>
        <thead><tr><th>{t("الاسم", "Name")}</th><th>{t("المؤسسة", "Organization")}</th><th>{t("الحالة", "Status")}</th><th>2FA</th><th /></tr></thead>
        <tbody>{list.data?.items.map((a) => (
          <tr key={a.id}><td>{a.name} <small dir="ltr">{a.email}</small></td><td>{a.org.name}</td><td>{a.status === "active" ? t("نشط", "Active") : t("موقوف", "Suspended")}</td><td>{a.totpEnabled ? t("مفعّل", "On") : t("لا", "Off")}</td>
            <td className="row">
              <button onClick={() => confirm(t("إعادة تعيين كلمة المرور؟", "Reset the password?")) && act(a, "reset-password")}>{t("إعادة تعيين", "Reset password")}</button>
              {a.totpEnabled && <button onClick={() => confirm(t("إلغاء التحقق الثنائي لهذا المسؤول؟", "Disable 2FA for this admin?")) && act(a, "disable-2fa")}>{t("إلغاء 2FA", "Disable 2FA")}</button>}
              <button className={a.status === "active" ? "danger" : ""} onClick={() => act(a, "status", { status: a.status === "active" ? "suspended" : "active" })}>{a.status === "active" ? t("إيقاف", "Suspend") : t("تفعيل", "Resume")}</button></td></tr>))}</tbody></table></div>
    </>
  );
}
