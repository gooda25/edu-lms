"use client";
import { useCallback, useEffect, useState } from "react";
import { HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import SummaryView from "@/course/SummaryView";
import Rewards from "@/course/Rewards";
import { useUserSession } from "@/lib/useUserSession";

type Kid = { id: string; name: string; relation: string; consentRequired: boolean; communicationsConsent: boolean; unit: string | null };
type KidDetail = { id: string; name: string; studentNo: string; unit: string | null; sections: { id: string; name: string; course: string; term: string; staff: { name: string; role: string }[] }[] };

// بوابة ولي الأمر والطالب: ولي الأمر بيشوف أبناءه بعد الموافقة، والطالب بيشوف نفسه
export default function Home() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const [kids, setKids] = useState<Kid[]>([]);
  const [detail, setDetail] = useState<KidDetail | null>(null);
  const [self, setSelf] = useState<{ name: string; studentNo: string; unit: string | null; sections: { id: string; name: string; course: string; term: string }[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [badges, setBadges] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    if (!me) return;
    try {
      if (me.kind === "guardian") {
        const ch: Kid[] = (await api("/me/children", { locale })).items; setKids(ch);
        const ov = (await api("/me/overview", { locale })).items as { id: string; overdue: number }[];
        setBadges(Object.fromEntries(ov.map((o) => [o.id, o.overdue])));
        setSel((cur) => (cur && ch.some((k) => k.id === cur && !k.consentRequired) ? cur : ch.find((k) => !k.consentRequired)?.id ?? null));
      }
      else if (me.kind === "student") setSelf(await api("/me/profile", { locale }));
    } catch (x: any) { setErr(x.message); }
  }, [me, locale]);
  useEffect(() => { if (ready) void load(); }, [ready, load]);
  if (!ready || !me) return null;

  async function consent(id: string, granted: boolean, kind = "data_processing") {
    setErr(null);
    try { await api(`/me/children/${id}/consent`, { body: { kind, granted }, locale }); setDetail(null); await load(); } catch (x: any) { setErr(x.message); }
  }
  async function open(id: string) { setErr(null); try { setDetail(await api(`/me/children/${id}`, { locale })); } catch (x: any) { setErr(x.message); } }
  const roleLabel = (r: string) => ({ teacher: t("معلم", "Teacher"), lecturer: t("محاضر", "Lecturer"), ta: t("معيد", "TA"), coordinator: t("منسق", "Coordinator") } as Record<string, string>)[r] ?? r;

  return (
    <>
      <TopBar title={me.kind === "guardian" ? t("أبنائي", "My children") : t("صفحتي", "My page")} />
      <main className="container">
        <p><a href="/courses"><button className="primary">{t("المقررات", "Courses")}</button></a></p>
        <Msg err={err} />
        {me.kind === "guardian" && kids.some((k) => !k.consentRequired) && (<>
          <nav className="tabs" aria-label={t("الأبناء", "Children")}>
            {kids.filter((k) => !k.consentRequired).map((k) => (
              <button key={k.id} aria-current={sel === k.id ? "true" : undefined} onClick={() => setSel(k.id)}>{k.name}{badges[k.id] ? ` (${badges[k.id]})` : ""}</button>))}
          </nav>
          {sel && <><Rewards path={`/me/children/${sel}/rewards`} locale={locale} /><SummaryView path={`/me/children/${sel}/summary`} locale={locale} onError={setErr} /></>}
        </>)}
        {me.kind === "student" && <><Rewards path="/me/rewards" locale={locale} /><SummaryView path="/me/summary" locale={locale} onError={setErr} /></>}
        {me.kind === "guardian" && kids.map((k) => (
          <div className="card" key={k.id}>
            <h3>{k.name}</h3>
            {k.consentRequired ? (<>
              <p>{t("للاطلاع على بيانات الابن يلزم موافقتك على معالجة بياناته.", "Your consent to process the child's data is required to view it.")} <HelpTip>{t("يمكنك سحب الموافقة في أي وقت من هذه الصفحة. نص الموافقة النهائي قيد المراجعة القانونية.", "You can withdraw consent at any time here. The final consent text is under legal review.")}</HelpTip></p>
              <button className="primary" onClick={() => consent(k.id, true)}>{t("أوافق", "I consent")}</button>
            </>) : (
              <div className="row">
                <button onClick={() => open(k.id)}>{t("عرض التفاصيل", "View details")}</button>
                <button className="danger" onClick={() => consent(k.id, false)}>{t("سحب الموافقة", "Withdraw consent")}</button>
              </div>)}
            <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
              <input type="checkbox" style={{ width: "auto" }} checked={k.communicationsConsent} onChange={(e) => consent(k.id, e.target.checked, "communications")} />
              {t("أوافق على استلام الرسائل خارج التطبيق (بريد، رسائل نصية، واتساب)", "I agree to receive messages outside the app (email, SMS, WhatsApp)")}
            </label>
            {detail?.id === k.id && (
              <div style={{ marginTop: 12 }}>
                <p>{t("الصف", "Grade")}: {detail.unit ?? "-"}</p>
                <ul>{detail.sections.map((s) => <li key={s.id}>{s.course} ({s.name}) - {s.term}{s.staff.length ? ` - ${s.staff.map((p) => `${p.name} (${roleLabel(p.role)})`).join("، ")}` : ""}</li>)}</ul>
              </div>)}
          </div>))}
        {me.kind === "student" && self && (
          <div className="card"><h3>{self.name}</h3><p>{t("الصف", "Grade")}: {self.unit ?? "-"}</p>
            <ul>{self.sections.map((s) => <li key={s.id}>{s.course} ({s.name}) - {s.term}</li>)}</ul></div>)}
        {!["guardian", "student"].includes(me.kind) && <div className="card">{t("هذه الصفحة لأولياء الأمور والطلاب. استخدم لوحة الإدارة.", "This page is for guardians and students. Use the admin panel.")}</div>}
      </main>
    </>
  );
}
