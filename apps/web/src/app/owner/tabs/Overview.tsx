"use client";
import { HelpTip, Msg } from "@/components";
import { usePrefs } from "@/lib/prefs";
import { api } from "@/lib/api";
import { fmtBytes, fmtDay, useTab } from "./shared";

type Ov = { totals: { orgs: number; schools: number; users: number; students: number; files: number; storageBytes: number }; disk: { totalBytes: number; freeBytes: number } | null; alerts: { failedLogins24h: number; failedByOrg: { orgId: string | null; name: string | null; count: number }[]; lockedAccounts: number; deadIntegrationEvents: number; expiredLicenses: number; serviceTokensActive: number; serviceTokenNewIp7d: number; secretsLocked: boolean; secretsUndecryptable: number }; feedbackNew: number; unknownAssistantQuestions7d: number };
type Fb = { items: { id: string; kind: string; message: string; org: string | null; createdAt: string }[] };
type Unk = { items: { id: string; question: string; createdAt: string }[] };

export default function Overview() {
  const { t } = usePrefs();
  const ov = useTab<Ov>("/owner/panel/overview");
  const fb = useTab<Fb>("/owner/panel/feedback");
  const unk = useTab<Unk>("/owner/panel/assistant-unknown");
  const o = ov.data;
  const warn = (on: boolean, ar: string, en: string) => on && <li><b>{t(ar, en)}</b></li>;
  return (
    <>
      <Msg err={ov.err ?? fb.err ?? unk.err} ok={fb.ok} />
      {o && (<>
        <section className="card" aria-labelledby="ov-n">
          <h3 id="ov-n">{t("أرقام عامة", "Totals")}</h3>
          <p>{t(`المؤسسات ${o.totals.orgs} | الفروع ${o.totals.schools} | المستخدمون ${o.totals.users} | الطلاب ${o.totals.students}`, `Organizations ${o.totals.orgs} | Branches ${o.totals.schools} | Users ${o.totals.users} | Students ${o.totals.students}`)}</p>
          <p>{t(`الملفات ${o.totals.files} (${fmtBytes(o.totals.storageBytes)})`, `Files ${o.totals.files} (${fmtBytes(o.totals.storageBytes)})`)}{o.disk && ` | ${t("مساحة السيرفر الحرة", "Server free space")}: ${fmtBytes(o.disk.freeBytes)} / ${fmtBytes(o.disk.totalBytes)}`}</p>
        </section>
        <section className="card" aria-labelledby="ov-a">
          <h3 id="ov-a">{t("تنبيهات الأمان والتشغيل", "Security and operations alerts")} <HelpTip>{t("القيم تتجدد من السجلات. الصفر معناه لا يوجد شيء يحتاج انتباهك.", "Values come from the logs. Zero means nothing needs attention.")}</HelpTip></h3>
          <ul>
            {warn(o.alerts.secretsLocked, "حفظ مفاتيح المزوّدين مقفول: اضبط SECRETS_KEY في Coolify", "Saving provider keys is locked: set SECRETS_KEY in Coolify")}
            {warn(o.alerts.secretsUndecryptable > 0, `${o.alerts.secretsUndecryptable} مفتاح محفوظ لكن غير قابل للفك (SECRETS_KEY تغيّر أو ضاع)`, `${o.alerts.secretsUndecryptable} saved key(s) cannot be decrypted (SECRETS_KEY changed or lost)`)}
            {warn(o.alerts.failedLogins24h > 0, `محاولات دخول فاشلة آخر 24 ساعة: ${o.alerts.failedLogins24h}`, `Failed logins in 24h: ${o.alerts.failedLogins24h}`)}
            {warn(o.alerts.lockedAccounts > 0, `حسابات مقفولة مؤقتًا: ${o.alerts.lockedAccounts}`, `Locked accounts: ${o.alerts.lockedAccounts}`)}
            {warn(o.alerts.deadIntegrationEvents > 0, `أحداث تكامل فاشلة نهائيًا: ${o.alerts.deadIntegrationEvents}`, `Dead integration events: ${o.alerts.deadIntegrationEvents}`)}
            {warn(o.alerts.expiredLicenses > 0, `تراخيص منتهية: ${o.alerts.expiredLicenses}`, `Expired licenses: ${o.alerts.expiredLicenses}`)}
            {warn(o.alerts.serviceTokenNewIp7d > 0, `توكن خدمة ظهر من عنوان جديد خلال أسبوع: ${o.alerts.serviceTokenNewIp7d}`, `Service token from a new IP in 7 days: ${o.alerts.serviceTokenNewIp7d}`)}
            {!o.alerts.secretsLocked && !o.alerts.secretsUndecryptable && !o.alerts.failedLogins24h && !o.alerts.lockedAccounts && !o.alerts.deadIntegrationEvents && !o.alerts.expiredLicenses && !o.alerts.serviceTokenNewIp7d && <li>{t("لا توجد تنبيهات", "No alerts")}</li>}
          </ul>
          {o.alerts.failedByOrg.length > 0 && <p><small>{t("أكتر مؤسسات بمحاولات فاشلة: ", "Most failed logins: ")}{o.alerts.failedByOrg.map((x) => `${x.name ?? "-"} (${x.count})`).join("، ")}</small></p>}
        </section>
      </>)}
      <section className="card" aria-labelledby="ov-f">
        <h3 id="ov-f">{t(`اقتراحات ومشاكل المستخدمين (${o?.feedbackNew ?? 0} جديد)`, `User suggestions and problems (${o?.feedbackNew ?? 0} new)`)}</h3>
        {fb.data?.items.length === 0 && <p>{t("لا يوجد جديد", "Nothing new")}</p>}
        {fb.data?.items.map((f) => <p key={f.id}><b>{f.kind === "problem" ? t("مشكلة", "Problem") : t("اقتراح", "Suggestion")}</b> ({f.org}, {fmtDay(f.createdAt)}): {f.message} <button onClick={() => fb.run(async () => { await api(`/owner/panel/feedback/${f.id}`, { method: "PUT", body: { status: "done" }, locale: fb.locale }); })}>{t("تم", "Done")}</button></p>)}
      </section>
      <section className="card" aria-labelledby="ov-u">
        <h3 id="ov-u">{t("أسئلة المساعد غير المفهومة", "Unrecognized assistant questions")} <HelpTip>{t("أسئلة الإدارة اللي المساعد ماعرفش يصنّفها (بدون أسماء). تفيد في إضافة أنواع جديدة.", "Admin questions the assistant could not classify (no names). Useful for adding new intents.")}</HelpTip></h3>
        {unk.data?.items.length === 0 ? <p>{t("لا توجد أسئلة", "No questions")}</p> : <ul>{unk.data?.items.slice(0, 30).map((q) => <li key={q.id}>{q.question} <small>({fmtDay(q.createdAt)})</small></li>)}</ul>}
      </section>
    </>
  );
}
