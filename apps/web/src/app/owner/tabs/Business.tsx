"use client";
import { HelpTip, Msg } from "@/components";
import { usePrefs } from "@/lib/prefs";
import { fmtDay, useTab } from "./shared";

type Row = { id: string; name: string; plan: string | null; expiresAt: string | null; users: number; noActivity?: boolean };
type Biz = { totals: { orgs: number; active: number; suspended: number }; income: { annualByCurrency: Record<string, number> } | null; expired: Row[]; expiring: Row[]; trials: Row[]; lowUsage: Row[]; signups: { month: string; count: number }[] };

export default function Business() {
  const { t } = usePrefs();
  const b = useTab<Biz>("/owner/panel/business");
  const d = b.data;
  const table = (id: string, title: string, rows: Row[], empty: string) => (
    <section className="card table-wrap" aria-labelledby={id}>
      <h3 id={id}>{title} ({rows.length})</h3>
      {rows.length === 0 ? <p>{empty}</p> : <table><thead><tr><th>{t("المؤسسة", "Organization")}</th><th>{t("الباقة", "Plan")}</th><th>{t("الانتهاء", "Expires")}</th><th>{t("المستخدمون", "Users")}</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td>{r.name}{r.noActivity ? ` (${t("بدون نشاط", "no activity")})` : ""}</td><td>{r.plan ?? "-"}</td><td dir="ltr">{fmtDay(r.expiresAt)}</td><td>{r.users}</td></tr>)}</tbody></table>}
    </section>
  );
  return (
    <>
      <Msg err={b.err} />
      {d && (<>
        <section className="card" aria-labelledby="bz-n">
          <h3 id="bz-n">{t("الدخل", "Income")} <HelpTip>{t("مجموع الأسعار السنوية المسجّلة للتراخيص السارية، لكل عملة. بيظهر «غير محدد» لحد ما تُسجَّل أسعار (التسعير آخر مرحلة).", "Sum of recorded annual prices of active licenses, per currency. Shows Not set until prices are recorded (pricing comes last).")}</HelpTip></h3>
          <p>{d.income ? Object.entries(d.income.annualByCurrency).map(([c, v]) => `${v} ${c}`).join(" | ") : t("غير محدد", "Not set")}</p>
          <p>{t(`المؤسسات ${d.totals.orgs} (نشطة ${d.totals.active}، موقوفة ${d.totals.suspended})`, `Organizations ${d.totals.orgs} (active ${d.totals.active}, suspended ${d.totals.suspended})`)}</p>
        </section>
        {table("bz-e", t("تراخيص منتهية", "Expired licenses"), d.expired, t("لا يوجد", "None"))}
        {table("bz-x", t("تجديدات قريبة", "Upcoming renewals"), d.expiring, t("لا يوجد", "None"))}
        {table("bz-t", t("تجارب", "Trials"), d.trials, t("لا يوجد", "None"))}
        {table("bz-l", t("قليل الاستخدام", "Low usage"), d.lowUsage, t("لا يوجد", "None"))}
        <section className="card" aria-labelledby="bz-s">
          <h3 id="bz-s">{t("تسجيلات المؤسسات حسب الشهر", "Sign-ups by month")}</h3>
          <ul>{d.signups.map((s) => <li key={s.month}>{s.month}: {s.count}</li>)}</ul>
        </section>
      </>)}
    </>
  );
}
