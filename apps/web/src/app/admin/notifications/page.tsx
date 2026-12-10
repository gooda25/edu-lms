"use client";
import { useCallback, useEffect, useState } from "react";
import { AdminNav, HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { can, useUserSession } from "@/lib/useUserSession";

type Batch = { id: string; title: string; recipientCount: number; createdAt: string };
type Summary = { id: string; title: string; recipients: number; outcomes: Record<string, number>; channels: Record<string, Record<string, number>> };
type Rec = { notificationId: string; recipient: { id: string; name: string; kind: string }; outcome: string; deliveries: { id: string; channel: string; status: string; attempts: number; lastError: string | null }[] };
type Sec = { id: string; name: string; course: { code: string } };

const OUT: Record<string, [string, string]> = { read: ["قرأها", "Read"], delivered: ["وصلت (بتأكيد المزوّد)", "Delivered (provider confirmed)"], sent: ["أُرسلت (بانتظار التأكيد)", "Sent (awaiting confirmation)"], pending: ["قيد الإرسال", "Pending"], in_app_only: ["في التطبيق فقط", "In app only"] };
const ST: Record<string, [string, string]> = { queued: ["في الطابور", "Queued"], sending: ["جارٍ الإرسال", "Sending"], sent: ["أُرسلت", "Sent"], delivered: ["وصلت", "Delivered"], read: ["مقروءة", "Read"], failed: ["فشلت", "Failed"], bounced: ["ارتدّت", "Bounced"], skipped: ["تخطّتها", "Skipped"] };
const REASON: Record<string, [string, string]> = { no_address: ["لا يوجد عنوان", "No address"], no_consent: ["لا توجد موافقة", "No consent"], muted_by_user: ["كتمها المستلم", "Muted by recipient"], provider_not_configured: ["القناة غير مفعّلة بعد", "Channel not enabled yet"] };
const CH: Record<string, [string, string]> = { in_app: ["التطبيق", "App"], push: ["جهاز", "Push"], email: ["بريد", "Email"], sms: ["نصية", "SMS"], whatsapp: ["واتساب", "WhatsApp"] };

export default function AdminNotifications() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const [batches, setBatches] = useState<Batch[]>([]);
  const [sections, setSections] = useState<Sec[]>([]);
  const [sel, setSel] = useState<Summary | null>(null);
  const [recs, setRecs] = useState<Rec[]>([]);
  const [filter, setFilter] = useState("");
  const [stats, setStats] = useState<{ guardians: number; reached: number; reachedPercent: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [f, setF] = useState({ title: "", body: "", to: "guardians", sectionIds: [] as string[] });
  const [key, setKey] = useState(() => crypto.randomUUID());

  const load = useCallback(async () => {
    try {
      setBatches((await api("/admin/notifications/batches", { locale })).items);
      setSections((await api("/admin/academic/sections?take=200", { locale })).items);
      try { setStats(await api("/admin/notifications/stats?days=7", { locale })); } catch { setStats(null); }
    } catch (x: any) { setErr(x.message); }
  }, [locale]);
  useEffect(() => { if (ready) void load(); }, [ready, load]);
  const open = useCallback(async (id: string, outcome = "") => {
    try {
      setSel(await api(`/admin/notifications/batches/${id}`, { locale }));
      setRecs((await api(`/admin/notifications/batches/${id}/recipients?take=100${outcome ? `&outcome=${outcome}` : ""}`, { locale })).items);
    } catch (x: any) { setErr(x.message); }
  }, [locale]);
  if (!ready || !me) return null;

  async function send(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setOk(null);
    try {
      const r = await api("/admin/notifications/broadcast", { body: { ...f, sectionIds: f.sectionIds.length ? f.sectionIds : undefined }, locale, headers: { "idempotency-key": key } } as any);
      setOk(t(`تم الإرسال إلى ${r.result.recipients} مستلم`, `Sent to ${r.result.recipients} recipients`));
      setF({ ...f, title: "", body: "" }); setKey(crypto.randomUUID()); await load(); await open(r.result.batchId);
    } catch (x: any) { setErr(x.message); }
  }
  async function retry(id: string) { try { await api(`/admin/notifications/deliveries/${id}/retry`, { method: "POST", body: {}, locale }); setOk(t("أُعيدت المحاولة", "Retry queued")); if (sel) await open(sel.id, filter); } catch (x: any) { setErr(x.message); } }
  const tr = (m: Record<string, [string, string]>, k: string) => (m[k] ? t(m[k]![0], m[k]![1]) : k);
  const needSection = !can(me, "student.manage");

  return (
    <>
      <TopBar title={t("الإشعارات", "Notifications")} />
      <main className="container">
        <AdminNav permissions={me.permissions} />
        <Msg err={err} ok={ok} />
        {stats && <div className="card">{t(`وصلت رسالة بتأكيد المزوّد أو بفتحها إلى ${stats.reached} من ${stats.guardians} ولي أمر (${stats.reachedPercent}%) خلال آخر 7 أيام`, `Confirmed delivery or read for ${stats.reached} of ${stats.guardians} guardians (${stats.reachedPercent}%) in the last 7 days`)}</div>}
        {can(me, "notification.send") && (
          <form className="card" onSubmit={send}>
            <h3>{t("إرسال إعلان", "Send an announcement")} <HelpTip>{t("تصل الرسالة في التطبيق فورًا، ثم بالقنوات التي يفضّلها كل مستلم. ولي الأمر لأكثر من طفل يستلم رسالة واحدة. تظهر نتيجة التسليم لكل مستلم أدناه.", "The message reaches the app at once, then each recipient's preferred channels. A guardian of several children gets one message. Delivery results per recipient are shown below.")}</HelpTip></h3>
            <div className="grid2">
              <div><label htmlFor="to">{t("إلى", "To")}</label>
                <select id="to" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })}><option value="guardians">{t("أولياء الأمور", "Guardians")}</option><option value="students">{t("الطلاب", "Students")}</option><option value="both">{t("الطلاب وأولياء الأمور", "Students and guardians")}</option><option value="teachers">{t("المعلمون", "Teachers")}</option></select></div>
              <div><label htmlFor="sc">{t(needSection ? "الشعب (مطلوب)" : "الشعب (اختياري، وإلا المؤسسة كلها)", needSection ? "Sections (required)" : "Sections (optional, otherwise everyone)")}</label>
                <select id="sc" multiple size={4} required={needSection} value={f.sectionIds} onChange={(e) => setF({ ...f, sectionIds: [...e.target.selectedOptions].map((o) => o.value) })}>
                  {sections.map((s) => <option key={s.id} value={s.id}>{s.course.code} {s.name}</option>)}</select></div>
            </div>
            <label htmlFor="ti">{t("العنوان", "Title")}</label><input id="ti" required minLength={2} maxLength={150} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
            <label htmlFor="bo">{t("النص", "Message")}</label><textarea id="bo" required minLength={2} maxLength={2000} rows={4} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
            <p><button className="primary">{t("إرسال", "Send")}</button></p>
          </form>)}

        <div className="card table-wrap"><table>
          <thead><tr><th>{t("العنوان", "Title")}</th><th>{t("المستلمون", "Recipients")}</th><th>{t("الوقت", "Time")}</th><th /></tr></thead>
          <tbody>{batches.map((b) => <tr key={b.id}><td>{b.title}</td><td>{b.recipientCount}</td><td>{new Date(b.createdAt).toLocaleString(locale)}</td><td><button onClick={() => { setFilter(""); void open(b.id); }}>{t("نتيجة التسليم", "Delivery result")}</button></td></tr>)}</tbody></table></div>

        {sel && (
          <div className="card">
            <h3>{sel.title}</h3>
            <div className="row">{Object.entries(sel.outcomes).map(([k, v]) => (
              <button key={k} aria-selected={filter === k} onClick={() => { setFilter(filter === k ? "" : k); void open(sel.id, filter === k ? "" : k); }}>{tr(OUT, k)}: <b>{v}</b></button>))}</div>
            <div className="table-wrap" style={{ marginTop: 8 }}><table>
              <thead><tr><th>{t("المستلم", "Recipient")}</th><th>{t("النتيجة", "Outcome")}</th><th>{t("القنوات", "Channels")}</th><th /></tr></thead>
              <tbody>{recs.map((r) => (
                <tr key={r.notificationId}><td>{r.recipient.name}</td><td>{tr(OUT, r.outcome)}</td>
                  <td>{r.deliveries.map((d) => <div key={d.id}>{tr(CH, d.channel)}: {tr(ST, d.status)}{d.lastError ? ` (${tr(REASON, d.lastError)})` : ""}{d.attempts > 1 ? ` x${d.attempts}` : ""}{["failed", "bounced"].includes(d.status) && can(me, "notification.send") && <> <button onClick={() => retry(d.id)}>{t("إعادة المحاولة", "Retry")}</button></>}</div>)}</td><td /></tr>))}</tbody></table></div>
          </div>)}
      </main>
    </>
  );
}
