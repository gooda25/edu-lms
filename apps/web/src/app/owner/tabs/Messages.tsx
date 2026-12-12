"use client";
import { useState } from "react";
import { HelpTip, Msg } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { fmtDay, useTab } from "./shared";

// رسائل المالك لمسؤولي المؤسسات: لكل المؤسسات النشطة أو لمؤسسات محددة
export default function Messages() {
  const { t } = usePrefs();
  const hist = useTab<{ items: { id: string; subject: string; body: string; recipients: number; createdAt: string; orgIds: string[] }[] }>("/owner/panel/messages");
  const orgs = useTab<{ items: { id: string; name: string }[] }>("/owner/panel/orgs");
  const [f, setF] = useState({ subject: "", body: "", orgIds: [] as string[] });
  return (
    <>
      <Msg err={hist.err ?? orgs.err} ok={hist.ok} />
      <form className="card" onSubmit={(e) => { e.preventDefault(); void hist.run(async () => { const r = await api("/owner/panel/messages", { body: { subject: f.subject, body: f.body, ...(f.orgIds.length ? { orgIds: f.orgIds } : {}) }, locale: hist.locale }); setF({ subject: "", body: "", orgIds: [] }); return t(`وصلت لـ${r.recipients} مسؤول في ${r.orgs} مؤسسة`, `Sent to ${r.recipients} admins in ${r.orgs} organizations`); }); }}>
        <h3>{t("رسالة لمسؤولي المؤسسات", "Message to organization admins")} <HelpTip>{t("بتوصل كإشعار داخل المنصة وعلى القنوات المفعّلة. من غير تحديد مؤسسات بتروح لكل المؤسسات النشطة.", "Delivered as an in-app notification and on enabled channels. With no organizations selected it goes to all active organizations.")}</HelpTip></h3>
        <label htmlFor="ms">{t("العنوان", "Subject")}</label><input id="ms" required minLength={2} maxLength={150} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} />
        <label htmlFor="mb">{t("النص", "Text")}</label><textarea id="mb" required minLength={2} maxLength={3000} rows={4} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
        <fieldset style={{ border: 0, padding: 0 }}><legend>{t("المؤسسات (فاضي = الكل)", "Organizations (empty = all)")}</legend>
          {orgs.data?.items.map((o) => <label key={o.id} style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}><input type="checkbox" style={{ width: "auto" }} checked={f.orgIds.includes(o.id)} onChange={(e) => setF({ ...f, orgIds: e.target.checked ? [...f.orgIds, o.id] : f.orgIds.filter((x) => x !== o.id) })} />{o.name}</label>)}
        </fieldset>
        <p><button className="primary">{t("إرسال", "Send")}</button></p>
      </form>
      <div className="card"><h3>{t("الرسائل السابقة", "Sent messages")}</h3>
        {hist.data?.items.length === 0 && <p>{t("لا توجد رسائل", "No messages")}</p>}
        {hist.data?.items.map((m) => <p key={m.id}><b>{m.subject}</b> <small>({fmtDay(m.createdAt)}, {t(`${m.recipients} مستلم`, `${m.recipients} recipients`)})</small><br />{m.body}</p>)}</div>
    </>
  );
}
