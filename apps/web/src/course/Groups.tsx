"use client";
import { useCallback, useEffect, useState } from "react";
import { HelpTip } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import type { Ctx } from "./shared";

type G = { id: string; name: string; members: { id: string; name: string }[] };

// مجموعات الشعبة للمشاريع الجماعية. التسليم الجماعي بيتنسخ لكل الأعضاء والتصحيح فردي.
export default function Groups({ c }: { c: Ctx }) {
  const { t } = usePrefs();
  const [groups, setGroups] = useState<G[]>([]);
  const [roster, setRoster] = useState<{ id: string; name: string }[]>([]);
  const [name, setName] = useState("");
  const [pick, setPick] = useState<string[]>([]);
  const editor = c.role === "editor";
  const load = useCallback(async () => {
    try {
      setGroups((await api(`/courses/${c.sectionId}/groups`, { locale: c.locale })).items);
      if (editor) setRoster((await api(`/courses/${c.sectionId}/roster`, { locale: c.locale })).items);
    } catch (x: any) { c.setErr(x.message); }
  }, [c, editor]);
  useEffect(() => { void load(); }, [load]);
  const taken = new Set(groups.flatMap((g) => g.members.map((m) => m.id)));

  const create = async (e: React.FormEvent) => {
    e.preventDefault(); c.setErr(null);
    try { await api(`/courses/${c.sectionId}/groups`, { body: { name, studentIds: pick }, locale: c.locale }); setName(""); setPick([]); c.setOk(t("أُنشئت المجموعة", "Group created")); await load(); } catch (x: any) { c.setErr(x.message); }
  };
  const del = async (id: string) => { if (!confirm(t("حذف المجموعة؟", "Delete the group?"))) return; try { await api(`/courses/groups/${id}`, { method: "DELETE", locale: c.locale }); await load(); } catch (x: any) { c.setErr(x.message); } };

  if (!editor && groups.length === 0) return null;
  return (
    <section className="card" aria-labelledby="grp-h">
      <h3 id="grp-h">{t("المجموعات", "Groups")} {editor && <HelpTip>{t("أنشئ مجموعات ثم فعّل «تكليف جماعي» عند إنشاء التكليف. يسلّم أي عضو فيصل التسليم لكل الأعضاء، ويُصحَّح كل عضو على حدة.", "Create groups, then enable group assignment when creating the assignment. Any member submits for all, and each member is graded separately.")}</HelpTip>}</h3>
      {groups.map((g) => <p key={g.id}><b>{g.name}</b>: {g.members.map((m) => m.name).join("، ")} {editor && <button aria-label={t(`حذف ${g.name}`, `Delete ${g.name}`)} onClick={() => del(g.id)}>×</button>}</p>)}
      {editor && (
        <form onSubmit={create}>
          <label htmlFor="gn">{t("اسم المجموعة", "Group name")}</label><input id="gn" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          <fieldset style={{ border: 0, padding: 0, margin: "8px 0" }}><legend>{t("الأعضاء", "Members")}</legend>
            {roster.filter((s) => !taken.has(s.id)).map((s) => <label key={s.id} style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}><input type="checkbox" style={{ width: "auto" }} checked={pick.includes(s.id)} onChange={(e) => setPick(e.target.checked ? [...pick, s.id] : pick.filter((x) => x !== s.id))} />{s.name}</label>)}
          </fieldset>
          <p><button className="primary" disabled={!pick.length}>{t("إنشاء مجموعة", "Create group")}</button></p>
        </form>)}
    </section>
  );
}
