"use client";
import { useCallback, useEffect, useState } from "react";
import { HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { getSession, setSession } from "@/lib/session";
import { useSession } from "@/lib/useSession";
import Admins from "./tabs/Admins";
import Business from "./tabs/Business";
import Keys from "./tabs/Keys";
import { LicensesTab, PlansTab } from "./tabs/Licenses";
import Logs from "./tabs/Logs";
import Messages from "./tabs/Messages";
import Overview from "./tabs/Overview";
import Security from "./tabs/Security";

type TabId = "overview" | "orgs" | "licenses" | "plans" | "admins" | "security" | "tokens" | "settings" | "keys" | "providers" | "messages" | "business" | "logs";
// مجموعات التبويبات (نفس تنظيم لوحة مكتباتي). التسعير والباقات جاهزة بس فاضية لحد ما أحمد يقرر.
const TAB_GROUPS: { ar: string; en: string; tabs: [TabId, string, string][] }[] = [
  { ar: "الرئيسية", en: "Home", tabs: [["overview", "نظرة عامة", "Overview"]] },
  { ar: "المدارس والعملاء", en: "Schools and customers", tabs: [["orgs", "المؤسسات", "Organizations"], ["licenses", "التراخيص", "Licenses"], ["plans", "الباقات", "Plans"]] },
  { ar: "الحسابات والأمان", en: "Accounts and security", tabs: [["admins", "المسؤولون", "Admins"], ["security", "الأمان والتكامل", "Security and integration"], ["tokens", "توكنات الخدمة", "Service tokens"]] },
  { ar: "إعدادات المنصة", en: "Platform settings", tabs: [["settings", "إعدادات المنصة", "Platform settings"], ["keys", "مفاتيح المزوّدين", "Provider keys"], ["providers", "مزوّدو الإشعارات", "Notification providers"]] },
  { ar: "الأنشطة والتواصل", en: "Activities", tabs: [["messages", "رسائل للمسؤولين", "Messages to admins"]] },
  { ar: "التقارير", en: "Reports", tabs: [["business", "البيزنس", "Business"], ["logs", "السجلات", "Logs"]] },
];

type Org = { id: string; name: string; institutionType: string; country: string; currency?: string; dataRegion?: string; nameEn?: string | null; status: string; license: { plan: string; features: string[]; storageMb: number | null; expiresAt: string | null } | null; _count: { users: number; schools: number } };
type Tok = { id: string; name: string; scopes: string[]; expiresAt: string; revokedAt: string | null; lastUsedAt: string | null };

function OwnerLogin() {
  const { t, locale } = usePrefs();
  const [f, setF] = useState({ email: "", password: "", totp: "" });
  const [setup, setSetupState] = useState<{ token: string; secret?: string } | null>(null);
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);

  async function login(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    try {
      const r = await api("/owner/panel/login", { body: { ...f, totp: f.totp || undefined }, locale });
      if (r.setupRequired) {
        // 2FA إجباري: التوكن ده يفتح الإعداد بس
        const s = await api("/owner/panel/2fa/setup", { method: "POST", body: {}, locale, token: r.setupToken });
        setSetupState({ token: r.setupToken, secret: s.secret });
      } else setSession({ kind: "owner" });
    } catch (x: any) { setErr(x.message); }
  }
  async function enable(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    try {
      await api("/owner/panel/2fa/enable", { body: { code }, locale, token: setup!.token });
      setSetupState(null); setF({ ...f, totp: "" }); setCode("");
    } catch (x: any) { setErr(x.message); }
  }

  return (
    <main className="container">
      {!setup ? (
        <form className="card" onSubmit={login} style={{ maxWidth: 440, margin: "0 auto" }}>
          <h2>{t("دخول المالك", "Owner sign in")}</h2>
          <label htmlFor="oe">{t("البريد الإلكتروني", "Email")}</label>
          <input id="oe" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="username" />
          <label htmlFor="op">{t("كلمة المرور", "Password")}</label>
          <input id="op" type="password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="current-password" />
          <label htmlFor="ot">{t("رمز التحقق", "2FA code")}</label>
          <input id="ot" inputMode="numeric" value={f.totp} onChange={(e) => setF({ ...f, totp: e.target.value })} autoComplete="one-time-code" />
          <Msg err={err} />
          <p><button className="primary">{t("دخول", "Sign in")}</button></p>
        </form>
      ) : (
        <form className="card" onSubmit={enable} style={{ maxWidth: 440, margin: "0 auto" }}>
          <h2>{t("تفعيل التحقق الثنائي", "Enable two-factor")} <HelpTip>{t("أضف المفتاح إلى تطبيق المصادقة ثم أدخل الرمز الظاهر فيه. التفعيل إجباري للمالك.", "Add the key to your authenticator app, then enter the code. Mandatory for owners.")}</HelpTip></h2>
          <div className="msg-ok" dir="ltr">{setup.secret}</div>
          <label htmlFor="c">{t("الرمز", "Code")}</label>
          <input id="c" inputMode="numeric" required value={code} onChange={(e) => setCode(e.target.value)} />
          <Msg err={err} />
          <p><button className="primary">{t("تفعيل", "Enable")}</button></p>
        </form>
      )}
    </main>
  );
}

export default function Owner() {
  const { t, locale } = usePrefs();
  const session = useSession();
  const [tab, setTab] = useState<TabId>("overview");
  const [tabQ, setTabQ] = useState("");
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [tokens, setTokens] = useState<Tok[]>([]);
  const [settings, setSettings] = useState<{ key: string; value: unknown }[]>([]);
  type Def = { key: string; type: string; default: unknown; ar: string; en: string; shared: boolean; min?: number; max?: number };
  const [defs, setDefs] = useState<Def[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [prof, setProf] = useState<{ id: string; country: string; currency: string; dataRegion: string; nameEn: string; reason: string } | null>(null);
  type PS = { channel: string; selected: string | null; options: { id: string; label: string; env: string[]; settings: string[] }[]; configured: boolean; missingEnv: string[] };
  const [provs, setProvs] = useState<PS[]>([]);
  const [cfg, setCfg] = useState({ emailFrom: "", smsFrom: "", smsService: "", waTemplate: "", waAr: "ar", waEn: "en" });
  const [test, setTest] = useState({ channel: "email", to: "" });
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [no, setNo] = useState({ name: "", institutionType: "school", country: "EG", adminEmail: "", adminName: "", extraSchools: "" });
  const [lic, setLic] = useState<{ id: string; features: string; storageMb: string; days: string } | null>(null);
  const [nt, setNt] = useState({ name: "", scopes: ["read"] as string[] });
  const [ks, setKs] = useState({ key: "trial.defaults", value: '{"features":["lms.core"],"storageMb":500,"days":14}' });

  const load = useCallback(async () => {
    if (getSession()?.kind !== "owner") return;
    try {
      setOrgs((await api("/owner/panel/orgs", { locale })).items);
      setTokens((await api("/owner/panel/service-tokens", { locale })).items);
      const st = (await api("/owner/panel/settings", { locale })).items as { key: string; value: any }[];
      setSettings(st);
      setDefs(((await api("/owner/panel/settings", { locale })).defs ?? []) as Def[]);
      setProvs((await api("/owner/panel/notification-providers", { locale })).items);
      const pc = st.find((x) => x.key === "notifications.providerConfig")?.value ?? {};
      setCfg({ emailFrom: pc.email?.from ?? "", smsFrom: pc.sms?.from ?? "", smsService: pc.sms?.messagingServiceSid ?? "", waTemplate: pc.whatsapp?.templateName ?? "", waAr: pc.whatsapp?.languages?.ar ?? "ar", waEn: pc.whatsapp?.languages?.en ?? "en" });
    } catch (x: any) { setErr(x.message); }
  }, [locale]);
  useEffect(() => { if (session?.kind === "owner") void load(); }, [session, load]);

  // استعادة جلسة المالك من الكوكي بعد إعادة تحميل الصفحة
  useEffect(() => {
    if (session) { setRestoring(false); return; }
    api("/owner/panel/me", { locale }).then(() => setSession({ kind: "owner" })).catch(() => {}).finally(() => setRestoring(false));
  }, [session, locale]);

  if (restoring && !session) return null;
  if (session?.kind !== "owner") return (<><TopBar title={t("لوحة المالك", "Owner panel")} /><OwnerLogin /></>);

  const run = async (fn: () => Promise<void>) => { setErr(null); setOk(null); try { await fn(); await load(); } catch (x: any) { setErr(x.message); } };

  return (
    <>
      <TopBar title={t("لوحة المالك", "Owner panel")} />
      <main className="container">
        <p><label htmlFor="tab-search">{t("بحث في التبويبات", "Search tabs")}</label> <input id="tab-search" value={tabQ} onChange={(e) => setTabQ(e.target.value)} /></p>
        <nav aria-label={t("أقسام اللوحة", "Panel sections")}>
          {TAB_GROUPS.map((g) => {
            const shown = g.tabs.filter(([, ar, en]) => !tabQ || ar.includes(tabQ) || en.toLowerCase().includes(tabQ.toLowerCase()));
            if (!shown.length) return null;
            return (
              <div key={g.en} role="group" aria-label={t(g.ar, g.en)} style={{ marginBottom: 8 }}>
                <small>{t(g.ar, g.en)}</small>
                <div className="tabs">{shown.map(([k, ar, en]) => <button key={k} aria-current={tab === k ? "page" : undefined} onClick={() => setTab(k)}>{t(ar, en)}</button>)}</div>
              </div>);
          })}
        </nav>
        <Msg err={err} ok={ok} />

        {tab === "overview" && <Overview />}
        {tab === "licenses" && <LicensesTab />}
        {tab === "plans" && <PlansTab />}
        {tab === "admins" && <Admins />}
        {tab === "security" && <Security />}
        {tab === "keys" && <Keys />}
        {tab === "messages" && <Messages />}
        {tab === "business" && <Business />}
        {tab === "logs" && <Logs />}
        {tab === "orgs" && (<>
          <form className="card" onSubmit={(e) => { e.preventDefault(); void run(async () => {
            const r = await api("/owner/panel/orgs", { body: { ...no, extraSchools: no.extraSchools.split(/[\n،,]/).map((x) => x.trim()).filter(Boolean) }, locale });
            setOk(t(`تم الإنشاء. كود المؤسسة: ${r.code}. كلمة المرور المؤقتة (مرة واحدة): ${r.initialPassword}`, `Created. Institution code: ${r.code}. Temporary password (once): ${r.initialPassword}`));
          }); }}>
            <h3>{t("مؤسسة جديدة", "New institution")}</h3>
            <div className="grid2">
              <div><label htmlFor="on">{t("الاسم", "Name")}</label><input id="on" required minLength={2} value={no.name} onChange={(e) => setNo({ ...no, name: e.target.value })} /></div>
              <div><label htmlFor="ty">{t("النوع", "Type")}</label>
                <select id="ty" value={no.institutionType} onChange={(e) => setNo({ ...no, institutionType: e.target.value })}>
                  <option value="school">{t("مدرسة", "School")}</option><option value="university">{t("جامعة", "University")}</option><option value="institute">{t("معهد", "Institute")}</option>
                </select></div>
              <div><label htmlFor="co">{t("الدولة", "Country")}</label>
                <select id="co" value={no.country} onChange={(e) => setNo({ ...no, country: e.target.value })}>
                  <option value="EG">{t("مصر", "Egypt")}</option><option value="SA">{t("السعودية", "Saudi Arabia")}</option><option value="AE">{t("الإمارات", "UAE")}</option><option value="KW">{t("الكويت", "Kuwait")}</option><option value="QA">{t("قطر", "Qatar")}</option><option value="OM">{t("عُمان", "Oman")}</option><option value="BH">{t("البحرين", "Bahrain")}</option>
                </select></div>
              <div><label htmlFor="an">{t("اسم المدير", "Admin name")}</label><input id="an" required minLength={2} value={no.adminName} onChange={(e) => setNo({ ...no, adminName: e.target.value })} /></div>
              <div><label htmlFor="ae">{t("بريد المدير", "Admin email")}</label><input id="ae" type="email" required value={no.adminEmail} onChange={(e) => setNo({ ...no, adminEmail: e.target.value })} /></div>
            </div>
            <label htmlFor="xs">{t("فروع أو كليات إضافية (سطر لكل فرع، اختياري)", "Extra branches or faculties (one per line, optional)")}</label>
            <textarea id="xs" rows={3} value={no.extraSchools} onChange={(e) => setNo({ ...no, extraSchools: e.target.value })} />
            <p><button className="primary">{t("إنشاء", "Create")}</button></p>
          </form>
          <div className="card table-wrap"><table>
            <thead><tr><th>{t("الاسم", "Name")}</th><th>{t("الكود", "Code")}</th><th>{t("المستخدمون", "Users")}</th><th>{t("الباقة", "Plan")}</th><th>{t("الحالة", "Status")}</th><th /></tr></thead>
            <tbody>{orgs.map((o) => (
              <tr key={o.id}><td>{o.name}</td><td dir="ltr">{(o as Org & { code: string }).code}</td><td>{o._count.users}</td><td>{o.license?.plan ?? "-"}</td>
                <td>{o.status === "active" ? t("نشط", "Active") : t("موقوف", "Suspended")}</td>
                <td className="row">
                  <button onClick={() => setProf({ id: o.id, country: o.country, currency: o.currency ?? "", dataRegion: o.dataRegion ?? "eg", nameEn: o.nameEn ?? "", reason: "" })}>{t("الملف", "Profile")}</button>
                  <button onClick={() => setLic({ id: o.id, features: (o.license?.features ?? []).join(","), storageMb: String(o.license?.storageMb ?? ""), days: "" })}>{t("الترخيص", "License")}</button>
                  <button className={o.status === "active" ? "danger" : ""} onClick={() => run(async () => { await api(`/owner/panel/orgs/${o.id}/status`, { body: { status: o.status === "active" ? "suspended" : "active" }, locale }); })}>
                    {o.status === "active" ? t("إيقاف", "Suspend") : t("تفعيل", "Resume")}</button></td></tr>
            ))}</tbody></table></div>
          {prof && (
            <form className="card" onSubmit={(e) => { e.preventDefault(); void run(async () => {
              await api(`/owner/panel/orgs/${prof.id}/profile`, { method: "PUT", body: { country: prof.country, currency: prof.currency, dataRegion: prof.dataRegion, nameEn: prof.nameEn || null, reason: prof.reason }, locale });
              setProf(null); setOk(t("تم حفظ الملف", "Profile saved"));
            }); }}>
              <h3>{t("ملف المؤسسة", "Organization profile")} <HelpTip>{t("الدولة والعملة ومنطقة البيانات تحدد نظام الخصوصية المطبّق. التغيير يُسجَّل بسببه في سجل التدقيق.", "Country, currency and data region decide the privacy regime. Changes are audited with the reason.")}</HelpTip></h3>
              <div className="grid2">
                <div><label htmlFor="pc">{t("الدولة (رمزان)", "Country (2 letters)")}</label><input id="pc" required maxLength={2} dir="ltr" value={prof.country} onChange={(e) => setProf({ ...prof, country: e.target.value })} /></div>
                <div><label htmlFor="pcu">{t("العملة (3 أحرف)", "Currency (3 letters)")}</label><input id="pcu" required maxLength={3} dir="ltr" value={prof.currency} onChange={(e) => setProf({ ...prof, currency: e.target.value })} /></div>
                <div><label htmlFor="pr">{t("منطقة البيانات", "Data region")}</label><select id="pr" value={prof.dataRegion} onChange={(e) => setProf({ ...prof, dataRegion: e.target.value })}>{["eg", "sa", "ae", "qa", "kw", "om", "bh", "eu"].map((r) => <option key={r} value={r}>{r.toUpperCase()}</option>)}</select></div>
                <div><label htmlFor="pn">{t("الاسم بالإنجليزية", "English name")}</label><input id="pn" value={prof.nameEn} onChange={(e) => setProf({ ...prof, nameEn: e.target.value })} /></div>
              </div>
              <label htmlFor="pw">{t("سبب التغيير", "Reason for the change")}</label><input id="pw" required minLength={5} maxLength={300} value={prof.reason} onChange={(e) => setProf({ ...prof, reason: e.target.value })} />
              <p><button className="primary">{t("حفظ", "Save")}</button> <button type="button" onClick={() => setProf(null)}>{t("إلغاء", "Cancel")}</button></p>
            </form>)}
          {lic && (
            <form className="card" onSubmit={(e) => { e.preventDefault(); void run(async () => {
              await api(`/owner/panel/orgs/${lic.id}/license`, { method: "PUT", body: {
                plan: "custom", features: lic.features.split(",").map((x) => x.trim()).filter(Boolean),
                maxStudents: null, storageMb: lic.storageMb ? Number(lic.storageMb) : null,
                expiresAt: lic.days ? new Date(Date.now() + Number(lic.days) * 864e5).toISOString() : null }, locale });
              setLic(null); setOk(t("تم حفظ الترخيص", "License saved"));
            }); }}>
              <h3>{t("الترخيص", "License")} <HelpTip>{t("الميزات مفصولة بفواصل. اترك المساحة والمدة فارغتين لعدم التحديد.", "Comma-separated features. Leave storage and days empty for no limit.")}</HelpTip></h3>
              <label htmlFor="lf">{t("الميزات", "Features")}</label><input id="lf" dir="ltr" value={lic.features} onChange={(e) => setLic({ ...lic, features: e.target.value })} />
              <label htmlFor="ls">{t("مساحة التخزين (ميجابايت)", "Storage (MB)")}</label><input id="ls" inputMode="numeric" value={lic.storageMb} onChange={(e) => setLic({ ...lic, storageMb: e.target.value })} />
              <label htmlFor="ld">{t("مدة الصلاحية من اليوم (أيام)", "Valid for (days from today)")}</label><input id="ld" inputMode="numeric" value={lic.days} onChange={(e) => setLic({ ...lic, days: e.target.value })} />
              <p className="row"><button className="primary">{t("حفظ", "Save")}</button><button type="button" onClick={() => setLic(null)}>{t("إلغاء", "Cancel")}</button></p>
            </form>
          )}
        </>)}

        {tab === "tokens" && (<>
          <form className="card" onSubmit={(e) => { e.preventDefault(); void run(async () => {
            const r = await api("/owner/panel/service-tokens", { body: { name: nt.name, scopes: nt.scopes }, locale });
            setOk(t(`احفظ القيم الآن فلن تظهر ثانية. التوكن: ${r.token} ، مفتاح التوقيع: ${r.signingKey}`, `Save these now, they will not be shown again. Token: ${r.token} , signing key: ${r.signingKey}`));
          }); }}>
            <h3>{t("توكن خدمة جديد", "New service token")} <HelpTip>{t("للوحة الأم فقط. القراءة تعرض أرقامًا مجمّعة، والأوامر الأخرى موقّعة وتحتاج سببًا.", "For the parent console only. Read returns aggregates; other commands are signed and need a reason.")}</HelpTip></h3>
            <label htmlFor="tn">{t("الاسم", "Name")}</label><input id="tn" required minLength={2} value={nt.name} onChange={(e) => setNt({ ...nt, name: e.target.value })} />
            <div className="row" style={{ marginTop: 8 }}>
              {[["read", "قراءة", "Read"], ["license", "ترخيص", "License"], ["suspend", "إيقاف وتفعيل", "Suspend/resume"]].map(([k, ar, en]) => (
                <label key={k} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                  <input type="checkbox" style={{ width: "auto" }} checked={nt.scopes.includes(k!)} onChange={(e) => setNt({ ...nt, scopes: e.target.checked ? [...nt.scopes, k!] : nt.scopes.filter((x) => x !== k) })} />{t(ar!, en!)}
                </label>))}
            </div>
            <p><button className="primary" disabled={!nt.scopes.length}>{t("إنشاء", "Create")}</button></p>
          </form>
          <div className="card table-wrap"><table>
            <thead><tr><th>{t("الاسم", "Name")}</th><th>{t("الصلاحيات", "Scopes")}</th><th>{t("ينتهي", "Expires")}</th><th>{t("آخر استخدام", "Last used")}</th><th /></tr></thead>
            <tbody>{tokens.map((k) => (
              <tr key={k.id}><td>{k.name}</td><td dir="ltr">{k.scopes.join(",")}</td><td>{new Date(k.expiresAt).toLocaleDateString(locale)}</td>
                <td>{k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString(locale) : "-"}</td>
                <td>{k.revokedAt ? t("ملغي", "Revoked") : <button className="danger" onClick={() => run(async () => { await api(`/owner/panel/service-tokens/${k.id}/revoke`, { method: "POST", body: {}, locale }); })}>{t("إلغاء", "Revoke")}</button>}</td></tr>
            ))}</tbody></table></div>
        </>)}

        {tab === "providers" && (<>
          <div className="card table-wrap">
            <h3>{t("قنوات الإرسال", "Delivery channels")} <HelpTip>{t("اختر المزوّد لكل قناة هنا، وضع أسراره في متغيرات البيئة على الخادم (Coolify). القناة لا تعمل إلا بالاثنين معًا، وتظل مقفولة وتفشل بوضوح حتى ذلك الحين.", "Pick a provider per channel here and put its secrets in the server environment (Coolify). A channel works only with both; until then it stays off and fails clearly.")}</HelpTip></h3>
            <table><thead><tr><th>{t("القناة", "Channel")}</th><th>{t("المزوّد", "Provider")}</th><th>{t("الحالة", "Status")}</th><th>{t("الناقص", "Missing")}</th></tr></thead>
              <tbody>{provs.map((p) => (
                <tr key={p.channel}><td>{({ push: t("جهاز", "Push"), email: t("بريد", "Email"), sms: t("رسالة نصية", "SMS"), whatsapp: t("واتساب", "WhatsApp") } as Record<string, string>)[p.channel]}</td>
                  <td><select aria-label={p.channel} value={p.selected ?? ""} onChange={(e) => run(async () => {
                    const cur = (settings.find((x) => x.key === "notifications.providers")?.value ?? {}) as Record<string, string>;
                    const next = { ...cur }; if (e.target.value) next[p.channel] = e.target.value; else delete next[p.channel];
                    await api("/owner/panel/settings/notifications.providers", { method: "PUT", body: { value: next }, locale });
                  })}><option value="">{t("مقفولة", "Off")}</option>{p.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></td>
                  <td>{p.configured ? t("جاهزة", "Ready") : p.selected ? t("غير مكتملة", "Incomplete") : t("مقفولة", "Off")}</td>
                  <td dir="ltr">{p.missingEnv.join(", ") || "-"}</td></tr>))}</tbody></table>
          </div>
          <form className="card" onSubmit={(e) => { e.preventDefault(); void run(async () => {
            const value: Record<string, unknown> = {
              email: { from: cfg.emailFrom || undefined }, sms: { from: cfg.smsFrom || undefined, messagingServiceSid: cfg.smsService || undefined },
              whatsapp: { templateName: cfg.waTemplate || undefined, languages: { ar: cfg.waAr, en: cfg.waEn } },
            };
            await api("/owner/panel/settings/notifications.providerConfig", { method: "PUT", body: { value }, locale }); setOk(t("تم حفظ الإعدادات", "Settings saved"));
          }); }}>
            <h3>{t("إعدادات غير سرية", "Non-secret settings")}</h3>
            <div className="grid2">
              <div><label htmlFor="ef">{t("عنوان المرسل للبريد", "Email sender address")}</label><input id="ef" dir="ltr" placeholder="School <no-reply@school.com>" value={cfg.emailFrom} onChange={(e) => setCfg({ ...cfg, emailFrom: e.target.value })} /></div>
              <div><label htmlFor="sf">{t("رقم أو اسم مرسل الرسائل النصية", "SMS sender number or ID")}</label><input id="sf" dir="ltr" value={cfg.smsFrom} onChange={(e) => setCfg({ ...cfg, smsFrom: e.target.value })} /></div>
              <div><label htmlFor="ss">{t("معرّف Messaging Service (بدل الرقم)", "Messaging Service SID (instead of number)")}</label><input id="ss" dir="ltr" value={cfg.smsService} onChange={(e) => setCfg({ ...cfg, smsService: e.target.value })} /></div>
              <div><label htmlFor="wt">{t("اسم قالب واتساب المعتمد", "Approved WhatsApp template name")}</label><input id="wt" dir="ltr" value={cfg.waTemplate} onChange={(e) => setCfg({ ...cfg, waTemplate: e.target.value })} /></div>
              <div><label htmlFor="wa">{t("كود لغة القالب بالعربي", "Template language code (Arabic)")}</label><input id="wa" dir="ltr" value={cfg.waAr} onChange={(e) => setCfg({ ...cfg, waAr: e.target.value })} /></div>
              <div><label htmlFor="we">{t("كود لغة القالب بالإنجليزي", "Template language code (English)")}</label><input id="we" dir="ltr" value={cfg.waEn} onChange={(e) => setCfg({ ...cfg, waEn: e.target.value })} /></div>
            </div>
            <p><button className="primary">{t("حفظ", "Save")}</button></p>
          </form>
          <form className="card" onSubmit={(e) => { e.preventDefault(); void run(async () => {
            const r = await api("/owner/panel/notification-providers/test", { body: test, locale });
            if (r.ok) setOk(t(`أُرسلت الرسالة التجريبية عبر ${r.provider}. تأكد من وصولها فعلًا.`, `Test message sent via ${r.provider}. Confirm it actually arrived.`)); else setErr(`${r.provider}: ${r.error}`);
          }); }}>
            <h3>{t("رسالة تجريبية", "Test message")}</h3>
            <div className="grid2">
              <div><label htmlFor="tc">{t("القناة", "Channel")}</label><select id="tc" value={test.channel} onChange={(e) => setTest({ ...test, channel: e.target.value })}><option value="email">{t("بريد", "Email")}</option><option value="sms">{t("رسالة نصية", "SMS")}</option><option value="whatsapp">{t("واتساب", "WhatsApp")}</option><option value="push">{t("جهاز (رمز Expo)", "Push (Expo token)")}</option></select></div>
              <div><label htmlFor="tt">{t("إلى (بريد أو رقم بالصيغة الدولية أو رمز الجهاز)", "To (email, international number, or device token)")}</label><input id="tt" dir="ltr" required value={test.to} onChange={(e) => setTest({ ...test, to: e.target.value })} /></div>
            </div>
            <p><button className="primary">{t("إرسال تجريبي", "Send test")}</button></p>
          </form>
        </>)}

        {tab === "settings" && (<>
          <section className="card table-wrap" aria-labelledby="st-defs">
            <h3 id="st-defs">{t("إعدادات المنصة", "Platform settings")} <HelpTip>{t("كل رقم أو حد يخص المدارس يُضبط من هنا وليس من الكود. «مشترك» يعني نفس المفتاح عند منتج آخر (SMS أو مكتباتي).", "Every school-facing number or limit is set here, not in code. Shared means the same key exists in another product (SMS or Maktabaty).")}</HelpTip></h3>
            <table>
              <thead><tr><th>{t("الإعداد", "Setting")}</th><th>{t("الحالي", "Current")}</th><th>{t("تعديل", "Edit")}</th></tr></thead>
              <tbody>{defs.filter((d) => d.type !== "json").map((d) => {
                const cur = settings.find((x) => x.key === d.key)?.value;
                const val = draft[d.key] ?? String(cur ?? d.default);
                const save = () => run(async () => { await api(`/owner/panel/settings/${encodeURIComponent(d.key)}`, { method: "PUT", body: { value: d.type === "int" ? Number(val) : d.type === "bool" ? val === "true" : val }, locale }); setDraft((x) => { const n = { ...x }; delete n[d.key]; return n; }); setOk(t("تم الحفظ", "Saved")); });
                return (
                  <tr key={d.key}>
                    <td><label htmlFor={`d-${d.key}`}>{t(d.ar, d.en)}</label> <small dir="ltr">{d.key}</small>{d.shared && <b> ({t("مشترك", "shared")})</b>}</td>
                    <td>{cur === undefined ? <small>{t("افتراضي", "default")}: {String(d.default)}</small> : String(cur)}</td>
                    <td className="row">
                      {d.type === "bool" ? <input id={`d-${d.key}`} type="checkbox" style={{ width: "auto" }} checked={val === "true"} onChange={(e) => setDraft({ ...draft, [d.key]: String(e.target.checked) })} />
                        : <input id={`d-${d.key}`} dir="ltr" inputMode={d.type === "int" ? "numeric" : undefined} value={val} onChange={(e) => setDraft({ ...draft, [d.key]: e.target.value })} style={{ width: 130 }} />}
                      <button disabled={draft[d.key] === undefined} onClick={save}>{t("حفظ", "Save")}</button></td>
                  </tr>);
              })}</tbody>
            </table>
          </section>
          <form className="card" onSubmit={(e) => { e.preventDefault(); void run(async () => {
            await api(`/owner/panel/settings/${encodeURIComponent(ks.key)}`, { method: "PUT", body: { value: JSON.parse(ks.value) }, locale });
            setOk(t("تم الحفظ", "Saved"));
          }); }}>
            <h3>{t("إعداد", "Setting")} <HelpTip>{t("قيم الباقات والحدود والتجارب كلها هنا وليست في الكود. القيمة بصيغة JSON.", "Plans, limits and trials live here, not in code. Value is JSON.")}</HelpTip></h3>
            <label htmlFor="sk">{t("المفتاح", "Key")}</label><input id="sk" dir="ltr" required value={ks.key} onChange={(e) => setKs({ ...ks, key: e.target.value })} />
            <label htmlFor="sv">{t("القيمة", "Value")}</label><textarea id="sv" dir="ltr" rows={4} value={ks.value} onChange={(e) => setKs({ ...ks, value: e.target.value })} />
            <p><button className="primary">{t("حفظ", "Save")}</button></p>
          </form>
          <div className="card table-wrap"><table><tbody>{settings.map((s) => (
            <tr key={s.key}><td dir="ltr">{s.key}</td><td dir="ltr">{JSON.stringify(s.value)}</td>
              <td><button onClick={() => setKs({ key: s.key, value: JSON.stringify(s.value) })}>{t("تعديل", "Edit")}</button></td></tr>))}</tbody></table></div>
        </>)}
      </main>
    </>
  );
}
