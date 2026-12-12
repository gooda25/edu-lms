"use client";
import { HelpTip, Msg } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { setSession } from "@/lib/session";
import { useTab } from "./shared";

type Link = { id: string; organizationId: string; product: string; status: string; mode: string; externalOrganizationId: string; hasSigningKey: boolean; hasOidc: boolean };

// الأمان: 2FA إجباري للمالك (مفعّل دايمًا)، خروج من كل الأجهزة، وروابط التكامل مع المنتجات التانية
export default function Security() {
  const { t } = usePrefs();
  const links = useTab<{ items: Link[] }>("/owner/panel/product-links");
  return (
    <>
      <Msg err={links.err} ok={links.ok} />
      <section className="card" aria-labelledby="sc-1">
        <h3 id="sc-1">{t("جلسات المالك", "Owner sessions")} <HelpTip>{t("التحقق الثنائي إجباري لحساب المالك ولا يمكن إيقافه. «خروج من كل الأجهزة» يلغي كل الجلسات الحالية بما فيها هذه، فتدخل من جديد.", "Two-factor is mandatory for the owner account and cannot be turned off. Sign out everywhere cancels all current sessions including this one, so you sign in again.")}</HelpTip></h3>
        <p><button className="danger" onClick={() => confirm(t("الخروج من كل الأجهزة؟", "Sign out everywhere?")) && links.run(async () => { await api("/owner/panel/logout-all", { body: {}, locale: links.locale }); setSession(null); })}>{t("خروج من كل الأجهزة", "Sign out everywhere")}</button></p>
      </section>
      <section className="card table-wrap" aria-labelledby="sc-2">
        <h3 id="sc-2">{t("روابط التكامل مع المنتجات", "Product integration links")}</h3>
        <table>
          <thead><tr><th>{t("المنتج", "Product")}</th><th>{t("المؤسسة", "Organization")}</th><th>{t("الحالة", "Status")}</th><th>{t("الوضع", "Mode")}</th><th>{t("مفتاح التوقيع", "Signing key")}</th><th>SSO</th><th /></tr></thead>
          <tbody>
            {links.data?.items.length === 0 && <tr><td colSpan={7}>{t("لا توجد روابط", "No links")}</td></tr>}
            {links.data?.items.map((l) => <tr key={l.id}><td>{l.product}</td><td dir="ltr">{l.externalOrganizationId}</td><td>{l.status === "active" ? t("نشط", "Active") : t("موقوف", "Paused")}</td><td>{l.mode}</td><td>{l.hasSigningKey ? "✓" : "-"}</td><td>{l.hasOidc ? "✓" : "-"}</td>
              <td><button onClick={() => links.run(async () => { await api(`/owner/panel/product-links/${l.id}/${l.status === "active" ? "pause" : "resume"}`, { body: {}, locale: links.locale }); })}>{l.status === "active" ? t("إيقاف", "Pause") : t("تشغيل", "Resume")}</button></td></tr>)}
          </tbody>
        </table>
      </section>
    </>
  );
}
