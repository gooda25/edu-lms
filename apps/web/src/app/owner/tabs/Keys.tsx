"use client";
import { useState } from "react";
import { HelpTip, Msg } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { useTab } from "./shared";

type Def = { name: string; group: string; label: string; provider: string };
type St = { name: string; state: "saved" | "env" | "none" | "undecryptable"; last4: string | null; source: "db" | "env" | null };
type Data = { locked: boolean; defs: Def[]; items: St[] };
const GROUPS: [string, string, string][] = [["ai", "الذكاء الاصطناعي", "AI"], ["email", "البريد", "Email"], ["sms", "الرسائل النصية", "SMS"], ["push", "الدفع", "Push"], ["whatsapp", "واتساب", "WhatsApp"]];

// مفاتيح المزوّدين: كل مفتاح بحفظ واختبار لوحده (مفتاح واحد ما يبوظش الباقي)، وبتظهر آخر 4 حروف بس.
export default function Keys() {
  const { t } = usePrefs();
  const d = useTab<Data>("/owner/panel/secrets");
  const [val, setVal] = useState<Record<string, string>>({});
  const [res, setRes] = useState<Record<string, { ok: boolean; message: string }>>({});
  const st = (n: string) => d.data?.items.find((i) => i.name === n);
  const stateText = (s?: St) => !s || s.state === "none" ? t("غير مضبوط", "Not set") : s.state === "undecryptable" ? t("محفوظ لكن غير قابل للفك", "Saved but cannot be decrypted") : s.state === "saved" ? t(`محفوظ (…${s.last4})`, `Saved (…${s.last4})`) : t(`من متغير البيئة (…${s.last4})`, `From environment (…${s.last4})`);
  return (
    <>
      <Msg err={d.err} ok={d.ok} />
      {d.data?.locked && <div className="msg-err" role="alert">{t("حفظ المفاتيح مقفول: اضبط SECRETS_KEY (32 بايت base64) في Coolify وأعد التشغيل. المفاتيح الموجودة في متغيرات البيئة تظل شغّالة.", "Saving keys is locked: set SECRETS_KEY (32 bytes base64) in Coolify and restart. Keys already in environment variables keep working.")}</div>}
      <p><HelpTip>{t("القيمة المحفوظة تتشفّر قبل التخزين وتتقدّم على متغير البيئة. لو SECRETS_KEY ضاع أو اتغيّر تظهر «محفوظ لكن غير قابل للفك» والقناة تتوقف لحد ما تعيد إدخال المفتاح.", "A saved value is encrypted at rest and takes priority over the environment variable. If SECRETS_KEY is lost or changed it shows Saved but cannot be decrypted and the channel stops until you re-enter the key.")}</HelpTip></p>
      {GROUPS.map(([g, ar, en]) => (
        <section className="card table-wrap" key={g} aria-labelledby={`k-${g}`}>
          <h3 id={`k-${g}`}>{t(ar, en)}</h3>
          <table><tbody>{d.data?.defs.filter((x) => x.group === g).map((x) => {
            const s = st(x.name), r = res[x.name];
            return (
              <tr key={x.name}>
                <td><label htmlFor={`k-${x.name}`}>{x.label}</label> <small>({x.provider})</small><br /><small>{stateText(s)}</small>{s?.state === "undecryptable" && <b role="alert"> ⚠</b>}</td>
                <td className="row">
                  <input id={`k-${x.name}`} type="password" autoComplete="off" dir="ltr" disabled={d.data?.locked} value={val[x.name] ?? ""} onChange={(e) => setVal({ ...val, [x.name]: e.target.value })} placeholder={t("قيمة جديدة", "New value")} style={{ width: 220 }} />
                  <button disabled={d.data?.locked || !(val[x.name] ?? "").trim()} onClick={() => d.run(async () => { await api(`/owner/panel/secrets/${x.name}`, { method: "PUT", body: { value: val[x.name] }, locale: d.locale }); setVal({ ...val, [x.name]: "" }); return t("تم الحفظ", "Saved"); })}>{t("حفظ", "Save")}</button>
                  <button onClick={async () => { try { setRes({ ...res, [x.name]: await api(`/owner/panel/secrets/${x.name}/test`, { body: {}, locale: d.locale }) }); } catch (e: any) { setRes({ ...res, [x.name]: { ok: false, message: e.message } }); } }}>{t("اختبار", "Test")}</button>
                  {s?.source === "db" && <button className="danger" onClick={() => confirm(t("حذف المفتاح المحفوظ؟", "Delete the saved key?")) && d.run(async () => { await api(`/owner/panel/secrets/${x.name}`, { method: "DELETE", locale: d.locale }); })}>{t("حذف", "Delete")}</button>}
                  {r && <span role="status" style={{ color: r.ok ? "var(--success-text-aa, var(--success-text))" : "var(--danger-text-aa, var(--danger-text))" }}>{r.ok ? "✓ " : "✗ "}{r.message}</span>}
                </td>
              </tr>);
          })}</tbody></table>
        </section>))}
    </>
  );
}
