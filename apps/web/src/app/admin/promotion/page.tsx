"use client";
import { useCallback, useEffect, useState } from "react";
import { AdminNav, HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { useUserSession } from "@/lib/useUserSession";

type Year = { id: string; name: string };
type Preview = { year: { name: string }; policy: { auto: boolean; passPercent: number; maxFailedSubjects: number }; smsManaged: boolean; alreadyProcessed: number; total: Record<string, number>; units: ({ unitId: string; unit: string } & Record<string, number | string>)[]; students: { studentId: string; name: string; from: string; to: string; outcome: string; failedSubjects: number; reason: string | null }[] };

// الترقية السنوية: معاينة بالنتائج ثم تنفيذ. مع SMS بتبقى توصية فقط لأن SMS هو اللي بيرقّي.
export default function Promotion() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const [years, setYears] = useState<Year[]>([]);
  const [yearId, setYearId] = useState("");
  const [pv, setPv] = useState<Preview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  useEffect(() => { if (ready) api("/admin/academic/years", { locale }).then((r) => { setYears(r.items); setYearId((cur) => cur || r.items[0]?.id || ""); }).catch((x) => setErr(x.message)); }, [ready, locale]);
  const load = useCallback(async () => { if (!yearId) return; setErr(null); try { setPv(await api(`/admin/promotion/preview?yearId=${yearId}`, { locale })); } catch (x: any) { setErr(x.message); } }, [yearId, locale]);
  useEffect(() => { if (ready) void load(); }, [ready, load]);
  if (!ready || !me) return null;

  const label = (o: string) => ({ promoted: t("ترقية", "Promote"), repeated: t("إعادة السنة", "Repeat"), graduated: t("تخرج", "Graduate"), incomplete: t("درجات ناقصة", "Incomplete"), needs_mapping: t("يحتاج تحديد الصف التالي", "Needs next grade"), no_target: t("لا يوجد صف تالي", "No next grade") } as Record<string, string>)[o] ?? o;
  async function run() {
    if (!confirm(t("تنفيذ الترقية لكل الطلاب الجاهزين؟ سيصل إشعار للطالب وولي الأمر.", "Run promotion for all ready students? The student and guardians will be notified."))) return;
    setErr(null); setOk(null);
    try { const r = await api("/admin/promotion/run", { body: { yearId }, locale }); setOk(t(`تمت معالجة ${r.result.processed} طالبًا`, `${r.result.processed} students processed`)); await load(); } catch (x: any) { setErr(x.message); }
  }
  const pending = pv ? (pv.total.incomplete ?? 0) + (pv.total.needs_mapping ?? 0) + (pv.total.no_target ?? 0) : 0;

  return (
    <>
      <TopBar title={t("الترقية السنوية", "Annual promotion")} />
      <main className="container">
        <AdminNav permissions={me.permissions} />
        <Msg err={err} ok={ok} />
        <div className="card">
          <div className="row">
            <label htmlFor="yr" style={{ margin: 0 }}>{t("السنة الدراسية", "Academic year")}</label>
            <select id="yr" value={yearId} onChange={(e) => setYearId(e.target.value)}>{years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</select>
            <HelpTip>{t("يترقى الطالب إذا كان عدد المواد الراسب فيها ضمن الحد المسموح وكانت درجاته النهائية مقفولة. الطالب الراسب يعيد السنة. من عنده درجات ناقصة لا يتحرك حتى تكتمل. الترقية التلقائية تعمل بعد نهاية السنة للمؤسسات غير المربوطة بنظام SMS.", "A student is promoted if the number of failed subjects is within the allowed limit and the final grades are locked. A failing student repeats the year. Incomplete students do not move until grades are complete. Automatic promotion runs after the year ends for organizations not linked to SMS.")}</HelpTip>
          </div>
          {pv && <p>{t(`نسبة النجاح ${pv.policy.passPercent}%، والمواد المسموح الرسوب فيها ${pv.policy.maxFailedSubjects}`, `Pass mark ${pv.policy.passPercent}%, failed subjects allowed ${pv.policy.maxFailedSubjects}`)} {pv.policy.auto && !pv.smsManaged ? t("(الترقية التلقائية مفعّلة)", "(automatic promotion is on)") : ""}</p>}
          {pv?.smsManaged && <div className="msg-ok" role="status">{t("المؤسسة مربوطة بنظام SMS: هو الذي يجري الترقية وتصلنا نتيجتها. هذه المعاينة توصية فقط.", "This organization is linked to SMS: it runs the promotion and we receive the result. This preview is a recommendation only.")}</div>}
        </div>
        {pv && (<>
          <div className="card">
            <h3>{t("الملخص", "Summary")}</h3>
            <p>{Object.entries(pv.total).map(([k, v]) => `${label(k)}: ${v}`).join("  |  ") || t("لا يوجد طلاب بانتظار الترقية", "No students waiting")}{pv.alreadyProcessed ? `  |  ${t("تمت معالجتهم", "Processed")}: ${pv.alreadyProcessed}` : ""}</p>
            {pending > 0 && <p><small>{t(`${pending} طالبًا يحتاجون مراجعة قبل الترقية (درجات ناقصة أو صف تالٍ غير محدد)`, `${pending} students need review before promotion (incomplete grades or no next grade)`)}</small></p>}
            {!pv.smsManaged && <p><button className="primary" onClick={run} disabled={!(pv.total.promoted || pv.total.repeated)}>{t("تنفيذ الترقية", "Run promotion")}</button></p>}
          </div>
          <div className="card table-wrap"><table>
            <thead><tr><th>{t("الطالب", "Student")}</th><th>{t("من", "From")}</th><th>{t("إلى", "To")}</th><th>{t("النتيجة", "Result")}</th><th>{t("مواد راسب فيها", "Failed")}</th></tr></thead>
            <tbody>{pv.students.map((s) => <tr key={s.studentId}><td>{s.name}</td><td>{s.from}</td><td>{s.to || "-"}</td><td>{label(s.outcome)}</td><td>{s.failedSubjects}</td></tr>)}</tbody></table></div>
        </>)}
      </main>
    </>
  );
}
