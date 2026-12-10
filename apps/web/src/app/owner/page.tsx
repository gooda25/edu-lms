"use client";
import { useCallback, useEffect, useState } from "react";
import { HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { getSession, setSession } from "@/lib/session";
import { useSession } from "@/lib/useSession";

type Org = { id: string; name: string; institutionType: string; country: string; status: string; license: { plan: string; features: string[]; storageMb: number | null; expiresAt: string | null } | null; _count: { users: number; schools: number } };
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
  const [tab, setTab] = useState<"orgs" | "tokens" | "settings">("orgs");
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [tokens, setTokens] = useState<Tok[]>([]);
  const [settings, setSettings] = useState<{ key: string; value: unknown }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [no, setNo] = useState({ name: "", institutionType: "school", country: "EG", adminEmail: "", adminName: "" });
  const [lic, setLic] = useState<{ id: string; features: string; storageMb: string; days: string } | null>(null);
  const [nt, setNt] = useState({ name: "", scopes: ["read"] as string[] });
  const [ks, setKs] = useState({ key: "trial.defaults", value: '{"features":["lms.core"],"storageMb":500,"days":14}' });

  const load = useCallback(async () => {
    if (getSession()?.kind !== "owner") return;
    try {
      setOrgs((await api("/owner/panel/orgs", { locale })).items);
      setTokens((await api("/owner/panel/service-tokens", { locale })).items);
      setSettings((await api("/owner/panel/settings", { locale })).items);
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
        <div className="tabs" role="tablist">
          {(["orgs", "tokens", "settings"] as const).map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
              {k === "orgs" ? t("المؤسسات", "Institutions") : k === "tokens" ? t("توكنات الخدمة", "Service tokens") : t("إعدادات المنصة", "Platform settings")}
            </button>
          ))}
        </div>
        <Msg err={err} ok={ok} />

        {tab === "orgs" && (<>
          <form className="card" onSubmit={(e) => { e.preventDefault(); void run(async () => {
            const r = await api("/owner/panel/orgs", { body: no, locale });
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
            <p><button className="primary">{t("إنشاء", "Create")}</button></p>
          </form>
          <div className="card table-wrap"><table>
            <thead><tr><th>{t("الاسم", "Name")}</th><th>{t("الكود", "Code")}</th><th>{t("المستخدمون", "Users")}</th><th>{t("الباقة", "Plan")}</th><th>{t("الحالة", "Status")}</th><th /></tr></thead>
            <tbody>{orgs.map((o) => (
              <tr key={o.id}><td>{o.name}</td><td dir="ltr">{(o as Org & { code: string }).code}</td><td>{o._count.users}</td><td>{o.license?.plan ?? "-"}</td>
                <td>{o.status === "active" ? t("نشط", "Active") : t("موقوف", "Suspended")}</td>
                <td className="row">
                  <button onClick={() => setLic({ id: o.id, features: (o.license?.features ?? []).join(","), storageMb: String(o.license?.storageMb ?? ""), days: "" })}>{t("الترخيص", "License")}</button>
                  <button className={o.status === "active" ? "danger" : ""} onClick={() => run(async () => { await api(`/owner/panel/orgs/${o.id}/status`, { body: { status: o.status === "active" ? "suspended" : "active" }, locale }); })}>
                    {o.status === "active" ? t("إيقاف", "Suspend") : t("تفعيل", "Resume")}</button></td></tr>
            ))}</tbody></table></div>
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

        {tab === "settings" && (<>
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
