"use client";
import { useState } from "react";
import { Msg } from "@/components";
import { usePrefs } from "@/lib/prefs";
import { useTab } from "./shared";

type L = { id: string; at: string; orgId: string | null; action: string; actorType: string; targetType: string | null; targetId: string | null; ip: string | null };

// سجل التراخيص والأمان عبر المؤسسات (للقراءة فقط، والسجل نفسه لا يتعدّل)
export default function Logs() {
  const { t } = usePrefs();
  const [kind, setKind] = useState("all");
  const logs = useTab<{ items: L[]; total?: number }>(`/owner/panel/audit?kind=${kind}`);
  return (
    <>
      <Msg err={logs.err} />
      <p><label htmlFor="lk">{t("النوع", "Type")}</label> <select id="lk" value={kind} onChange={(e) => setKind(e.target.value)}><option value="all">{t("الكل", "All")}</option><option value="license">{t("التراخيص", "Licenses")}</option><option value="security">{t("الأمان", "Security")}</option></select></p>
      <div className="card table-wrap"><table>
        <caption className="sr-only">{t("السجل", "Log")}</caption>
        <thead><tr><th>{t("الوقت", "Time")}</th><th>{t("الفعل", "Action")}</th><th>{t("الفاعل", "Actor")}</th><th>{t("الهدف", "Target")}</th><th>IP</th></tr></thead>
        <tbody>{logs.data?.items.map((l) => <tr key={l.id}><td dir="ltr">{new Date(l.at).toISOString().replace("T", " ").slice(0, 16)}</td><td dir="ltr">{l.action}</td><td>{l.actorType}</td><td dir="ltr">{l.targetType ? `${l.targetType} ${l.targetId?.slice(0, 8) ?? ""}` : "-"}</td><td dir="ltr">{l.ip ?? "-"}</td></tr>)}</tbody></table></div>
    </>
  );
}
