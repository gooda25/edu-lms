"use client";
import { useCallback, useEffect, useState } from "react";
import { HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { useUserSession } from "@/lib/useUserSession";

type N = { id: string; title: string; body: string; createdAt: string; readAt: string | null };
type Prefs = { channels: string[]; defaultChannels: string[]; quietStart: string | null; quietEnd: string | null; mutedCategories: string[] };
const CHANNELS: [string, string, string][] = [["push", "إشعار على الجهاز", "Device push"], ["email", "البريد الإلكتروني", "Email"], ["sms", "رسالة نصية", "SMS"], ["whatsapp", "واتساب", "WhatsApp"]];

export default function Notifications() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const [items, setItems] = useState<N[]>([]);
  const [unread, setUnread] = useState(0);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      window.dispatchEvent(new Event("lms:notifications-changed"));
      const r = await api("/me/notifications?take=50", { locale });
      setItems(r.items); setUnread(r.unread);
      setPrefs(await api("/me/notification-preferences", { locale }));
    } catch (x: any) { setErr(x.message); }
  }, [locale]);
  useEffect(() => { if (ready) void load(); }, [ready, load]);
  if (!ready || !me) return null;

  const read = async (id: string) => { try { await api(`/me/notifications/${id}/read`, { method: "POST", body: {}, locale }); void load(); } catch (x: any) { setErr(x.message); } };
  const readAll = async () => { try { await api("/me/notifications/read-all", { method: "POST", body: {}, locale }); void load(); } catch (x: any) { setErr(x.message); } };
  const effective = prefs ? (prefs.channels.length ? prefs.channels : prefs.defaultChannels) : [];
  const move = (c: string, d: -1 | 1) => {
    if (!prefs) return;
    const list = [...effective]; const i = list.indexOf(c); const j = i + d;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    setPrefs({ ...prefs, channels: list });
  };
  const toggle = (c: string, on: boolean) => prefs && setPrefs({ ...prefs, channels: on ? [...effective, c] : effective.filter((x) => x !== c) });
  async function save(e: React.FormEvent) {
    e.preventDefault(); if (!prefs) return; setErr(null); setOk(null);
    try {
      await api("/me/notification-preferences", { method: "PUT", body: { channels: effective, quietStart: prefs.quietStart || null, quietEnd: prefs.quietEnd || null, mutedCategories: prefs.mutedCategories }, locale });
      setOk(t("تم حفظ التفضيلات", "Preferences saved")); void load();
    } catch (x: any) { setErr(x.message); }
  }
  const label = (c: string) => { const r = CHANNELS.find((x) => x[0] === c)!; return t(r[1], r[2]); };

  return (
    <>
      <TopBar title={t("الإشعارات", "Notifications")} />
      <main className="container">
        <Msg err={err} ok={ok} />
        <div className="card">
          <div className="row"><h3 style={{ margin: 0 }}>{t("الوارد", "Inbox")} {unread > 0 && <b>({unread})</b>}</h3><span className="spacer" />
            <button disabled={!unread} onClick={readAll}>{t("تعليم الكل كمقروء", "Mark all read")}</button></div>
          {items.length === 0 && <p>{t("لا توجد إشعارات", "No notifications")}</p>}
          <ul style={{ listStyle: "none", padding: 0 }}>{items.map((n) => (
            <li key={n.id} style={{ padding: "10px 0", borderBottom: "1px solid var(--border)", fontWeight: n.readAt ? 400 : 700 }}>
              <div>{n.title}</div><div style={{ fontWeight: 400, whiteSpace: "pre-wrap" }}>{n.body}</div>
              <small>{new Date(n.createdAt).toLocaleString(locale)}</small>{" "}
              {!n.readAt && <button onClick={() => read(n.id)}>{t("مقروء", "Read")}</button>}
            </li>))}</ul>
        </div>
        {prefs && (
          <form className="card" onSubmit={save}>
            <h3>{t("تفضيلات الإشعارات", "Notification preferences")} <HelpTip>{t("الرسالة تصلك في التطبيق دائمًا. القنوات الأخرى تُجرَّب بالترتيب، وإذا فشلت الأولى تنتقل للتي بعدها. رسائل الحساب مثل استعادة كلمة المرور لا تُكتم.", "Messages always reach the app. Other channels are tried in order; if the first fails the next is used. Account messages such as password reset cannot be muted.")}</HelpTip></h3>
            <p>{t("القنوات بالترتيب", "Channels in order")}</p>
            {CHANNELS.map(([c]) => {
              const on = effective.includes(c); const i = effective.indexOf(c);
              return (<div className="row" key={c}>
                <label style={{ display: "inline-flex", gap: 6, alignItems: "center", margin: 0 }}><input type="checkbox" style={{ width: "auto" }} checked={on} onChange={(e) => toggle(c, e.target.checked)} />{label(c)}</label>
                {on && <><button type="button" disabled={i === 0} onClick={() => move(c, -1)} aria-label={t("أعلى", "Up")}>↑</button><button type="button" disabled={i === effective.length - 1} onClick={() => move(c, 1)} aria-label={t("أسفل", "Down")}>↓</button></>}
              </div>);
            })}
            <div className="grid2">
              <div><label htmlFor="qs">{t("بداية ساعات الهدوء", "Quiet hours start")}</label><input id="qs" type="time" value={prefs.quietStart ?? ""} onChange={(e) => setPrefs({ ...prefs, quietStart: e.target.value })} /></div>
              <div><label htmlFor="qe">{t("نهاية ساعات الهدوء", "Quiet hours end")}</label><input id="qe" type="time" value={prefs.quietEnd ?? ""} onChange={(e) => setPrefs({ ...prefs, quietEnd: e.target.value })} /></div>
            </div>
            <p>{t("كتم", "Mute")}:
              {[["announcement", "الإعلانات", "Announcements"], ["academic", "الشؤون الأكاديمية", "Academic"]].map(([k, ar, en]) => (
                <label key={k} style={{ display: "inline-flex", gap: 6, alignItems: "center", marginInlineStart: 12 }}><input type="checkbox" style={{ width: "auto" }} checked={prefs.mutedCategories.includes(k!)} onChange={(e) => setPrefs({ ...prefs, mutedCategories: e.target.checked ? [...prefs.mutedCategories, k!] : prefs.mutedCategories.filter((x) => x !== k) })} />{t(ar!, en!)}</label>))}</p>
            <p><button className="primary">{t("حفظ", "Save")}</button></p>
          </form>)}
      </main>
    </>
  );
}
