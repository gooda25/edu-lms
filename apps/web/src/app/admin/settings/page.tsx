"use client";
import { useEffect, useState } from "react";
import { AdminNav, HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { useUserSession } from "@/lib/useUserSession";

type Org = { code: string; name: string; institutionType: string; country: string; timezone: string; calendar: string; weekendDays: number[]; curriculum: string | null; dpoName: string | null; dpoEmail: string | null; honorAccessHolds?: boolean; gamification?: boolean; aiAssistant?: boolean };
const DAYS: [number, string, string][] = [[6, "السبت", "Saturday"], [0, "الأحد", "Sunday"], [1, "الاثنين", "Monday"], [2, "الثلاثاء", "Tuesday"], [3, "الأربعاء", "Wednesday"], [4, "الخميس", "Thursday"], [5, "الجمعة", "Friday"]];

export default function Settings() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const [o, setO] = useState<Org | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  useEffect(() => { if (ready) api("/admin/org", { locale }).then(setO).catch((x) => setErr(x.message)); }, [ready, locale]);
  if (!ready || !me) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault(); if (!o) return; setErr(null); setOk(null);
    try {
      await api("/admin/org", { method: "PUT", body: { curriculum: o.curriculum || null, calendar: o.calendar, weekendDays: o.weekendDays, timezone: o.timezone, dpoName: o.dpoName || null, dpoEmail: o.dpoEmail || null, honorAccessHolds: !!o.honorAccessHolds, gamification: !!o.gamification, aiAssistant: !!o.aiAssistant }, locale });
      setOk(t("تم الحفظ", "Saved"));
    } catch (x: any) { setErr(x.message); }
  }
  return (
    <>
      <TopBar title={t("إعدادات المؤسسة", "Institution settings")} />
      <main className="container">
        <AdminNav permissions={me.permissions} />
        <Msg err={err} ok={ok} />
        {o && (
          <form className="card" onSubmit={save}>
            <h3>{o.name}</h3>
            <p>{t("كود الدخول", "Sign-in code")}: <b dir="ltr">{o.code}</b></p>
            <div className="grid2">
              <div><label htmlFor="cu">{t("المنهج", "Curriculum")}</label>
                <select id="cu" value={o.curriculum ?? ""} onChange={(e) => setO({ ...o, curriculum: e.target.value })}>
                  <option value="">-</option><option value="egyptian_national">{t("المنهج المصري", "Egyptian national")}</option><option value="igcse">IGCSE</option><option value="american">{t("أمريكي", "American")}</option><option value="ib">IB</option><option value="british">{t("بريطاني", "British")}</option><option value="other">{t("آخر", "Other")}</option>
                </select></div>
              <div><label htmlFor="ca">{t("التقويم", "Calendar")}</label>
                <select id="ca" value={o.calendar} onChange={(e) => setO({ ...o, calendar: e.target.value })}><option value="gregorian">{t("ميلادي", "Gregorian")}</option><option value="hijri">{t("هجري", "Hijri")}</option></select></div>
              <div><label htmlFor="tz">{t("المنطقة الزمنية", "Time zone")}</label><input id="tz" dir="ltr" value={o.timezone} onChange={(e) => setO({ ...o, timezone: e.target.value })} /></div>
            </div>
            <label>{t("أيام نهاية الأسبوع", "Weekend days")} <HelpTip>{t("مصر: الجمعة والسبت. السعودية: الجمعة والسبت. الإمارات: السبت والأحد.", "Egypt and Saudi Arabia: Friday and Saturday. UAE: Saturday and Sunday.")}</HelpTip></label>
            <div className="row">{DAYS.map(([d, ar, en]) => (
              <label key={d} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                <input type="checkbox" style={{ width: "auto" }} checked={o.weekendDays.includes(d)} onChange={(e) => setO({ ...o, weekendDays: e.target.checked ? [...o.weekendDays, d] : o.weekendDays.filter((x) => x !== d) })} />{t(ar, en)}</label>))}</div>
            <h3 style={{ marginTop: 16 }}>{t("مسؤول حماية البيانات", "Data protection officer")} <HelpTip>{t("بيانات الأطفال تتطلب مسؤولًا معيّنًا بحسب قانون حماية البيانات الشخصية.", "Children's data requires a designated officer under data protection law.")}</HelpTip></h3>
            <div className="grid2">
              <div><label htmlFor="dn">{t("الاسم", "Name")}</label><input id="dn" value={o.dpoName ?? ""} onChange={(e) => setO({ ...o, dpoName: e.target.value })} /></div>
              <div><label htmlFor="de">{t("البريد", "Email")}</label><input id="de" type="email" dir="ltr" value={o.dpoEmail ?? ""} onChange={(e) => setO({ ...o, dpoEmail: e.target.value })} /></div>
            </div>
            <div style={{ marginTop: 12 }}>
              <label style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}>
                <input id="hold" type="checkbox" style={{ width: "auto" }} checked={!!o.honorAccessHolds} onChange={(e) => setO({ ...o, honorAccessHolds: e.target.checked })} />
                {t("استقبال إيقاف الطلاب الإداري من SMS", "Accept administrative student holds from SMS")}
                <HelpTip>{t("عند التفعيل، الطالب الذي يوقفه نظام SMS لا يستطيع الدخول أو التسليم أو أداء الاختبارات، وتبقى بياناته ودرجاته كما هي، ويعود كل شيء فور فك الإيقاف. الميزة مقفولة افتراضيًا. ولي الأمر يظل يرى نتائج ابنه.", "When on, a student held by SMS cannot sign in, submit, or take quizzes. Their data and grades stay intact and everything returns as soon as the hold is released. Off by default. Guardians can still see their child's results.")}</HelpTip>
              </label>
            </div>
            <div style={{ marginTop: 12 }}>
              <label style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}>
                <input id="gam" type="checkbox" style={{ width: "auto" }} checked={!!o.gamification} onChange={(e) => setO({ ...o, gamification: e.target.checked })} />
                {t("تفعيل النقاط والشارات للطلاب", "Enable points and badges for students")}
                <HelpTip>{t("يحصل الطالب على نقاط عند إكمال الدروس والتسليم والاختبارات، وعلى شارات. لا يوجد ترتيب ولا مقارنة بين الطلاب. الميزة مقفولة افتراضيًا.", "Students earn points for lessons, submissions and quizzes, plus badges. There is no ranking or comparison between students. Off by default.")}</HelpTip>
              </label>
            </div>
            <div style={{ marginTop: 12 }}>
              <label style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}>
                <input id="aia" type="checkbox" style={{ width: "auto" }} checked={!!o.aiAssistant} onChange={(e) => setO({ ...o, aiAssistant: e.target.checked })} />
                {t("تفعيل المساعد الذكي", "Enable the AI assistant")}
                <HelpTip>{t("يرسل نص دروس المقرر وسؤال الطالب أو المعلم إلى مزوّد ذكاء اصطناعي خارجي، ولا يرسل بيانات شخصية. مقفول افتراضيًا. راجع سياسة الخصوصية وموافقة أولياء الأمور قبل التفعيل.", "Sends course lesson text and the question to an external AI provider, with no personal data. Off by default. Review your privacy policy and guardian consent before enabling.")}</HelpTip>
              </label>
            </div>
            <p><button className="primary">{t("حفظ", "Save")}</button></p>
          </form>)}
      </main>
    </>
  );
}
