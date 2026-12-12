"use client";
import { useState } from "react";
import { HelpTip, Msg } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { fmtDay, useTab } from "./shared";

type Lic = { plan: string; features: string[]; maxStudents: number | null; storageMb: number | null; expiresAt: string | null; annualPrice: string | null } | null;
type Org = { id: string; name: string; code: string; currency?: string; license: Lic };
type Plan = { key: string; name: string; features: string[]; limits: { maxStudents?: number | null; storageMb?: number | null }; annualPrice: string | null; sortOrder: number };
type Feat = { items: { key: string; label: string }[]; enforced: string[] };

// التراخيص: تعديل الحدود والميزات والتاريخ من غير تجديد، وتجديد المدة، وسعر سنوي اختياري (فاضي لحد ما التسعير يتحدد).
export function LicensesTab() {
  const { t } = usePrefs();
  const orgs = useTab<{ items: Org[] }>("/owner/panel/orgs");
  const feats = useTab<Feat>("/owner/panel/features");
  const plans = useTab<{ items: Plan[] }>("/owner/panel/plans");
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<{ id: string; features: string[]; maxStudents: string; storageMb: string; expiresAt: string; annualPrice: string; plan: string } | null>(null);
  const [renew, setRenew] = useState("365");
  const list = (orgs.data?.items ?? []).filter((o) => !q || o.name.toLowerCase().includes(q.toLowerCase()) || o.code.toLowerCase().includes(q.toLowerCase()));
  const locale = orgs.locale;
  const open = (o: Org) => setEdit({ id: o.id, features: o.license?.features ?? [], maxStudents: String(o.license?.maxStudents ?? ""), storageMb: String(o.license?.storageMb ?? ""), expiresAt: o.license?.expiresAt?.slice(0, 10) ?? "", annualPrice: o.license?.annualPrice ?? "", plan: o.license?.plan ?? "custom" });
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  return (
    <>
      <Msg err={orgs.err ?? plans.err} ok={orgs.ok} />
      <p><label htmlFor="lq">{t("بحث بالاسم أو الكود", "Search by name or code")}</label> <input id="lq" value={q} onChange={(e) => setQ(e.target.value)} /></p>
      <div className="card table-wrap"><table>
        <thead><tr><th>{t("المؤسسة", "Organization")}</th><th>{t("الباقة", "Plan")}</th><th>{t("الانتهاء", "Expires")}</th><th>{t("الطلاب", "Students")}</th><th>{t("المساحة", "Storage")}</th><th>{t("السعر السنوي", "Annual price")}</th><th /></tr></thead>
        <tbody>{list.map((o) => (
          <tr key={o.id}><td>{o.name} <small dir="ltr">{o.code}</small></td><td>{o.license?.plan ?? "-"}</td><td dir="ltr">{fmtDay(o.license?.expiresAt)}</td><td>{o.license?.maxStudents ?? "∞"}</td><td>{o.license?.storageMb ?? "∞"}</td><td>{o.license?.annualPrice ? `${o.license.annualPrice} ${o.currency ?? ""}` : "-"}</td>
            <td><button onClick={() => open(o)}>{t("تعديل", "Edit")}</button></td></tr>))}</tbody></table></div>
      {edit && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); void orgs.run(async () => {
          await api(`/owner/panel/orgs/${edit.id}/license`, { method: "PUT", body: { plan: edit.plan, features: edit.features, maxStudents: num(edit.maxStudents), storageMb: num(edit.storageMb), expiresAt: edit.expiresAt ? new Date(edit.expiresAt + "T23:59:59Z").toISOString() : null, annualPrice: num(edit.annualPrice) }, locale });
          setEdit(null); return t("تم حفظ الترخيص", "License saved");
        }); }}>
          <h3>{t("تعديل الترخيص", "Edit license")} <HelpTip>{t("حفظ التعديل لا يغيّر تاريخ الانتهاء إلا إذا غيّرته هنا. للتمديد استخدم «تجديد». الفراغ في الحدود يعني بلا حد. السعر السنوي اختياري.", "Saving does not change the expiry unless you change it here. Use Renew to extend. Empty limits mean unlimited. The annual price is optional.")}</HelpTip></h3>
          <div className="grid2">
            <div><label htmlFor="lp">{t("الباقة", "Plan")}</label><input id="lp" value={edit.plan} onChange={(e) => setEdit({ ...edit, plan: e.target.value })} list="lic-plans" /><datalist id="lic-plans">{plans.data?.items.map((p) => <option key={p.key} value={p.key} />)}</datalist></div>
            <div><label htmlFor="le">{t("تاريخ الانتهاء", "Expiry date")}</label><input id="le" type="date" value={edit.expiresAt} onChange={(e) => setEdit({ ...edit, expiresAt: e.target.value })} /></div>
            <div><label htmlFor="lm">{t("أقصى عدد طلاب", "Max students")}</label><input id="lm" inputMode="numeric" value={edit.maxStudents} onChange={(e) => setEdit({ ...edit, maxStudents: e.target.value })} /></div>
            <div><label htmlFor="ls">{t("المساحة (ميجا)", "Storage (MB)")}</label><input id="ls" inputMode="numeric" value={edit.storageMb} onChange={(e) => setEdit({ ...edit, storageMb: e.target.value })} /></div>
            <div><label htmlFor="lpr">{t("السعر السنوي (اختياري)", "Annual price (optional)")}</label><input id="lpr" inputMode="decimal" value={edit.annualPrice} onChange={(e) => setEdit({ ...edit, annualPrice: e.target.value })} /></div>
          </div>
          <fieldset style={{ border: 0, padding: 0 }}><legend>{t("الميزات", "Features")}</legend>
            {feats.data?.items.map((f) => <label key={f.key} style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}><input type="checkbox" style={{ width: "auto" }} checked={edit.features.includes(f.key)} onChange={(e) => setEdit({ ...edit, features: e.target.checked ? [...edit.features, f.key] : edit.features.filter((k) => k !== f.key) })} />{f.label} <small dir="ltr">{f.key}</small></label>)}
            {feats.data && <p><small>{t(`المفروضة حاليًا على الاستخدام: ${feats.data.enforced.join("، ")}. الباقي للتسجيل لحد ما التسعير يتحدد.`, `Currently enforced: ${feats.data.enforced.join(", ")}. The rest are recorded only until pricing is set.`)}</small></p>}
          </fieldset>
          <p><button className="primary">{t("حفظ", "Save")}</button> <button type="button" onClick={() => setEdit(null)}>{t("إلغاء", "Cancel")}</button></p>
          <div className="row">
            <label htmlFor="lr">{t("تجديد بعدد أيام", "Renew by days")}</label><input id="lr" inputMode="numeric" style={{ width: 100 }} value={renew} onChange={(e) => setRenew(e.target.value)} />
            <button type="button" onClick={() => orgs.run(async () => { await api(`/owner/panel/orgs/${edit.id}/license/renew`, { body: { days: Number(renew) }, locale }); setEdit(null); return t("تم التجديد", "Renewed"); })}>{t("تجديد", "Renew")}</button>
            {plans.data && plans.data.items.length > 0 && <>
              <label htmlFor="la">{t("تطبيق باقة", "Apply plan")}</label>
              <select id="la" defaultValue="" onChange={(e) => { const k = e.target.value; if (k) void orgs.run(async () => { await api(`/owner/panel/orgs/${edit.id}/license/apply-plan`, { body: { planKey: k }, locale }); setEdit(null); return t("تم تطبيق الباقة", "Plan applied"); }); }}><option value="">{t("اختر", "Choose")}</option>{plans.data.items.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</select></>}
          </div>
        </form>)}
    </>
  );
}

// الباقات: جدول فاضي لحد ما أحمد يقرر. مفيش باقة ولا سعر افتراضي.
export function PlansTab() {
  const { t } = usePrefs();
  const plans = useTab<{ items: Plan[] }>("/owner/panel/plans");
  const feats = useTab<Feat>("/owner/panel/features");
  const empty = { key: "", name: "", features: [] as string[], maxStudents: "", storageMb: "", annualPrice: "" };
  const [f, setF] = useState(empty);
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  return (
    <>
      <Msg err={plans.err} ok={plans.ok} />
      <form className="card" onSubmit={(e) => { e.preventDefault(); void plans.run(async () => {
        await api(`/owner/panel/plans/${f.key}`, { method: "PUT", body: { name: f.name, features: f.features, limits: { maxStudents: num(f.maxStudents), storageMb: num(f.storageMb) }, annualPrice: num(f.annualPrice) }, locale: plans.locale });
        setF(empty); return t("تم حفظ الباقة", "Plan saved");
      }); }}>
        <h3>{t("باقة", "Plan")} <HelpTip>{t("التسعير والباقات آخر مرحلة. الجدول فاضي عن قصد، أضف الباقة وقت ما تقرر. السعر اختياري.", "Pricing and plans come last. The table is empty on purpose, add a plan when you decide. The price is optional.")}</HelpTip></h3>
        <div className="grid2">
          <div><label htmlFor="pk">{t("المفتاح (إنجليزي صغير)", "Key (lowercase)")}</label><input id="pk" required pattern="[a-z0-9_]{2,40}" dir="ltr" value={f.key} onChange={(e) => setF({ ...f, key: e.target.value })} /></div>
          <div><label htmlFor="pn">{t("الاسم", "Name")}</label><input id="pn" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div><label htmlFor="pm">{t("أقصى طلاب", "Max students")}</label><input id="pm" inputMode="numeric" value={f.maxStudents} onChange={(e) => setF({ ...f, maxStudents: e.target.value })} /></div>
          <div><label htmlFor="ps">{t("المساحة (ميجا)", "Storage (MB)")}</label><input id="ps" inputMode="numeric" value={f.storageMb} onChange={(e) => setF({ ...f, storageMb: e.target.value })} /></div>
          <div><label htmlFor="pp">{t("السعر السنوي (اختياري)", "Annual price (optional)")}</label><input id="pp" inputMode="decimal" value={f.annualPrice} onChange={(e) => setF({ ...f, annualPrice: e.target.value })} /></div>
        </div>
        <fieldset style={{ border: 0, padding: 0 }}><legend>{t("الميزات", "Features")}</legend>
          {feats.data?.items.map((x) => <label key={x.key} style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}><input type="checkbox" style={{ width: "auto" }} checked={f.features.includes(x.key)} onChange={(e) => setF({ ...f, features: e.target.checked ? [...f.features, x.key] : f.features.filter((k) => k !== x.key) })} />{x.label}</label>)}
        </fieldset>
        <p><button className="primary">{t("حفظ الباقة", "Save plan")}</button></p>
      </form>
      <div className="card table-wrap"><table>
        <caption className="sr-only">{t("الباقات", "Plans")}</caption>
        <thead><tr><th>{t("الباقة", "Plan")}</th><th>{t("الميزات", "Features")}</th><th>{t("الحدود", "Limits")}</th><th>{t("السعر", "Price")}</th><th /></tr></thead>
        <tbody>
          {plans.data?.items.length === 0 && <tr><td colSpan={5}>{t("لا توجد باقات بعد", "No plans yet")}</td></tr>}
          {plans.data?.items.map((p) => <tr key={p.key}><td>{p.name} <small dir="ltr">{p.key}</small></td><td>{p.features.join("، ") || "-"}</td><td>{[p.limits.maxStudents && `${p.limits.maxStudents} ${t("طالب", "students")}`, p.limits.storageMb && `${p.limits.storageMb} MB`].filter(Boolean).join(" | ") || "-"}</td><td>{p.annualPrice ?? "-"}</td>
            <td><button onClick={() => setF({ key: p.key, name: p.name, features: p.features, maxStudents: String(p.limits.maxStudents ?? ""), storageMb: String(p.limits.storageMb ?? ""), annualPrice: p.annualPrice ?? "" })}>{t("تعديل", "Edit")}</button> <button className="danger" aria-label={t(`حذف ${p.name}`, `Delete ${p.name}`)} onClick={() => confirm(t("حذف الباقة؟", "Delete the plan?")) && plans.run(async () => { await api(`/owner/panel/plans/${p.key}`, { method: "DELETE", locale: plans.locale }); })}>{t("حذف", "Delete")}</button></td></tr>)}
        </tbody></table></div>
    </>
  );
}
