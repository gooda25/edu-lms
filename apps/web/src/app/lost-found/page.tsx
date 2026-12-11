"use client";
import { useCallback, useEffect, useState } from "react";
import { HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { FileImg } from "@/lib/FileImg";
import { usePrefs } from "@/lib/prefs";
import { uploadSchoolFile } from "@/lib/upload";
import { useUserSession } from "@/lib/useUserSession";

type Item = { id: string; title: string; description: string; foundPlace: string | null; foundDate: string | null; photoFileIds: string[]; status: string; createdAt: string; returnedToName?: string | null; returnedAt?: string | null; schoolId: string };
type Claim = { id: string; contactName: string; guardianName: string | null; contact: string | null; section: string | null; grade: string | null; classroom: string | null; lostAt: string | null; message: string; status: string; source: string; item: { title: string; photoFileIds: string[]; status: string } };
type Perm = { manage: boolean; claims: boolean; settings: boolean };
const EMPTY_CLAIM = { studentName: "", section: "", grade: "", classroom: "", lostAt: "", message: "" };

// المفقودات: الكل يشوف المعروض ويطلب الاستلام، والمسؤول يضيف ويسلّم ويدير الرابط العام
export default function LostFound() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const [perm, setPerm] = useState<Perm>({ manage: false, claims: false, settings: false });
  const [items, setItems] = useState<Item[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [newCount, setNewCount] = useState(0);
  const [lists, setLists] = useState<{ sections: string[]; grades: string[] }>({ sections: [], grades: [] });
  const [view, setView] = useState<"found" | "returned" | "claims" | "settings">("found");
  const [q, setQ] = useState("");
  const [schools, setSchools] = useState<{ id: string; name: string }[]>([]);
  const [schoolId, setSchoolId] = useState("");
  const [f, setF] = useState({ title: "", description: "", foundPlace: "" });
  const [files, setFiles] = useState<File[]>([]);
  const [claimFor, setClaimFor] = useState<string | null>(null);
  const [cf, setCf] = useState(EMPTY_CLAIM);
  const [pub, setPub] = useState<{ enabled: boolean; token: string | null }>({ enabled: false, token: null });
  const [handlers, setHandlers] = useState<{ id: string; name: string; email: string; lostFoundHandler: boolean }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const sq = schoolId ? `schoolId=${schoolId}` : "";

  useEffect(() => { if (ready) api("/lost-found/permissions", { locale }).then(setPerm).catch((x) => setErr(x.message)); }, [ready, locale]);
  useEffect(() => { if (ready && perm.settings && !me?.schoolId) api("/admin/schools", { locale }).then((r) => { setSchools(r.items); setSchoolId((c) => c || r.items[0]?.id || ""); }).catch(() => undefined); }, [ready, perm.settings, me, locale]);
  const load = useCallback(async () => {
    if (!ready) return;
    setErr(null);
    try {
      if (view === "found" || view === "returned") { const r = await api(`/lost-found?status=${view}&q=${encodeURIComponent(q)}${sq ? "&" + sq : ""}`, { locale }); setItems(r.items); if (r.sections) setLists({ sections: r.sections, grades: r.grades }); }
      if (view === "claims") { const r = await api(`/lost-found/claims?status=new${sq ? "&" + sq : ""}`, { locale }); setClaims(r.items); setNewCount(r.newCount); }
      if (view === "settings" && perm.settings) { setPub(await api(`/lost-found/settings${sq ? "?" + sq : ""}`, { locale })); setHandlers((await api("/lost-found/handlers", { locale })).items); }
    } catch (x: any) { setErr(x.message); }
  }, [ready, view, q, sq, locale, perm.settings]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (ready && perm.claims) api(`/lost-found/claims?status=new${sq ? "&" + sq : ""}`, { locale }).then((r) => setNewCount(r.newCount)).catch(() => undefined); }, [ready, perm.claims, sq, locale]);
  if (!ready || !me) return null;

  const run = async (fn: () => Promise<void>) => { setErr(null); setOk(null); try { await fn(); await load(); } catch (x: any) { setErr(x.message); } };
  const add = (e: React.FormEvent) => { e.preventDefault(); void run(async () => {
    const ids: string[] = []; for (const file of files.slice(0, 4)) ids.push(await uploadSchoolFile(file, "lostfound", schoolId || me.schoolId));
    await api("/lost-found", { body: { title: f.title, description: f.description, foundPlace: f.foundPlace || null, photoFileIds: ids, schoolId: schoolId || undefined }, locale });
    setF({ title: "", description: "", foundPlace: "" }); setFiles([]); setOk(t("أُضيف الغرض", "Item added"));
  }); };
  const sendClaim = (e: React.FormEvent) => { e.preventDefault(); void run(async () => { await api(`/lost-found/${claimFor}/claim`, { body: cf, locale }); setClaimFor(null); setCf(EMPTY_CLAIM); setOk(t("تم إرسال طلبك إلى مسؤول المفقودات", "Your request was sent")); }); };
  const give = (it: Item) => { const name = prompt(t("اسم المستلم", "Receiver name")); if (name) void run(async () => { await api(`/lost-found/${it.id}`, { method: "PUT", body: { status: "returned", returnedToName: name }, locale }); }); };

  const tabs: [typeof view, string, string][] = [["found", "المعروض", "On display"], ...(perm.manage ? ([["returned", "المسلّم", "Handed over"], ["claims", `طلبات الاستلام${newCount ? ` (${newCount})` : ""}`, `Claims${newCount ? ` (${newCount})` : ""}`]] as [typeof view, string, string][]) : []), ...(perm.settings ? ([["settings", "الإعدادات", "Settings"]] as [typeof view, string, string][]) : [])];

  return (
    <>
      <TopBar title={t("المفقودات", "Lost and found")} />
      <main className="container">
        <Msg err={err} ok={ok} />
        <nav className="tabs" aria-label={t("أقسام المفقودات", "Lost and found sections")}>
          {tabs.map(([k, ar, en]) => <button key={k} aria-current={view === k ? "page" : undefined} onClick={() => setView(k)}>{t(ar, en)}</button>)}
        </nav>
        {schools.length > 1 && <p><label htmlFor="lfs">{t("الفرع", "Branch")}</label> <select id="lfs" value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>{schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></p>}

        {perm.manage && view === "found" && (
          <form className="card" onSubmit={add}>
            <h3>{t("إضافة غرض", "Add an item")} <HelpTip>{t("أضف الأغراض التي عُثر عليها ليتعرف عليها أصحابها. حتى 4 صور.", "Add found items so owners can recognize them. Up to 4 photos.")}</HelpTip></h3>
            <div className="grid2">
              <div><label htmlFor="lft">{t("اسم الغرض", "Item name")}</label><input id="lft" required minLength={2} maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
              <div><label htmlFor="lfp">{t("مكان العثور", "Where it was found")}</label><input id="lfp" maxLength={120} value={f.foundPlace} onChange={(e) => setF({ ...f, foundPlace: e.target.value })} /></div>
            </div>
            <label htmlFor="lfd">{t("وصف", "Description")}</label><textarea id="lfd" rows={2} maxLength={1000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
            <label htmlFor="lfi">{t("الصور", "Photos")}</label><input id="lfi" type="file" accept="image/png,image/jpeg" multiple onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, 4))} />
            <p><button className="primary">{t("إضافة", "Add")}</button></p>
          </form>)}

        {(view === "found" || view === "returned") && (<>
          <p><label htmlFor="lfq">{t("بحث", "Search")}</label> <input id="lfq" value={q} onChange={(e) => setQ(e.target.value)} /></p>
          {items.length === 0 && <div className="card">{t("لا توجد أغراض", "No items")}</div>}
          {items.map((it) => (
            <article className="card" key={it.id} aria-label={it.title}>
              <div className="row"><h3 style={{ margin: 0 }}>{it.title}</h3><span className="spacer" />{it.foundPlace && <span>{it.foundPlace}</span>}</div>
              {it.description && <p>{it.description}</p>}
              <div className="row">{it.photoFileIds.map((id) => <FileImg key={id} id={id} alt={it.title} locale={locale} />)}</div>
              {view === "returned" && <p>{t("سُلّم إلى", "Handed to")}: {it.returnedToName}</p>}
              <div className="row">
                {view === "found" && !perm.manage && <button className="primary" onClick={() => { setClaimFor(it.id); setCf(EMPTY_CLAIM); }}>{t("هذا غرضي", "This is mine")}</button>}
                {perm.manage && view === "found" && <button onClick={() => give(it)}>{t("تسليم يدوي", "Hand over")}</button>}
                {perm.manage && view === "returned" && <button onClick={() => run(async () => { await api(`/lost-found/${it.id}/reopen`, { body: {}, locale }); })}>{t("إعادة للعرض", "Reopen")}</button>}
                {perm.manage && <button className="danger" aria-label={t(`حذف ${it.title}`, `Delete ${it.title}`)} onClick={() => confirm(t("حذف الغرض؟", "Delete the item?")) && run(async () => { await api(`/lost-found/${it.id}`, { method: "DELETE", locale }); })}>{t("حذف", "Delete")}</button>}
              </div>
              {claimFor === it.id && (
                <form onSubmit={sendClaim}>
                  <h4>{t("بيانات تثبت أنه غرضك", "Details that show it is yours")}</h4>
                  <label htmlFor="cn">{t("اسم الطالب رباعيًا", "Student full name (four parts)")}</label><input id="cn" required value={cf.studentName} onChange={(e) => setCf({ ...cf, studentName: e.target.value })} />
                  <div className="grid2">
                    <div><label htmlFor="cs">{t("القسم أو الكلية", "Section or college")}</label><input id="cs" required list="lf-sections" value={cf.section} onChange={(e) => setCf({ ...cf, section: e.target.value })} /><datalist id="lf-sections">{lists.sections.map((s) => <option key={s} value={s} />)}</datalist></div>
                    <div><label htmlFor="cg">{t("الصف الدراسي", "Grade")}</label><input id="cg" required list="lf-grades" value={cf.grade} onChange={(e) => setCf({ ...cf, grade: e.target.value })} /><datalist id="lf-grades">{lists.grades.map((s) => <option key={s} value={s} />)}</datalist></div>
                    <div><label htmlFor="cc">{t("رقم الفصل", "Class number")}</label><input id="cc" required value={cf.classroom} onChange={(e) => setCf({ ...cf, classroom: e.target.value })} /></div>
                    <div><label htmlFor="cl">{t("متى فُقد", "When it was lost")}</label><input id="cl" required value={cf.lostAt} onChange={(e) => setCf({ ...cf, lostAt: e.target.value })} /></div>
                  </div>
                  <label htmlFor="cm">{t("رسالة", "Message")}</label><textarea id="cm" rows={2} maxLength={500} value={cf.message} onChange={(e) => setCf({ ...cf, message: e.target.value })} />
                  <p><button className="primary">{t("إرسال الطلب", "Send request")}</button> <button type="button" onClick={() => setClaimFor(null)}>{t("إلغاء", "Cancel")}</button></p>
                </form>)}
            </article>))}
        </>)}

        {view === "claims" && (<>
          {claims.length === 0 && <div className="card">{t("لا توجد طلبات جديدة", "No new requests")}</div>}
          {claims.map((c) => (
            <article className="card" key={c.id} aria-label={c.item.title}>
              <h3>{c.item.title}</h3>
              <p>{c.contactName}{c.guardianName ? ` (${t("ولي الأمر", "Guardian")}: ${c.guardianName})` : ""} {c.contact && <bdi dir="ltr">{c.contact}</bdi>}</p>
              <p>{[c.section, c.grade, c.classroom && `${t("فصل", "class")} ${c.classroom}`, c.lostAt].filter(Boolean).join(" | ")}</p>
              {c.message && <p>{c.message}</p>}
              <div className="row">
                <button className="primary" onClick={() => confirm(t("تسليم الغرض لصاحب هذا الطلب؟", "Hand the item to this requester?")) && run(async () => { await api(`/lost-found/claims/${c.id}/deliver`, { method: "PUT", body: {}, locale }); setOk(t("تم التسليم", "Handed over")); })}>{t("تسليم", "Hand over")}</button>
                <button onClick={() => run(async () => { await api(`/lost-found/claims/${c.id}`, { method: "PUT", body: { status: "rejected" }, locale }); })}>{t("رفض", "Reject")}</button>
              </div>
            </article>))}
        </>)}

        {view === "settings" && perm.settings && (<>
          <section className="card" aria-labelledby="lf-pub">
            <h3 id="lf-pub">{t("الرابط العام", "Public link")} <HelpTip>{t("رابط يستطيع أولياء الأمور فتحه بدون دخول لرؤية المعروض وطلب الاستلام. لا يظهر فيه أي اسم. أعد توليده إذا انتشر.", "A link guardians can open without signing in to see items and request them. No names appear. Regenerate it if it leaks.")}</HelpTip></h3>
            <label style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}><input type="checkbox" style={{ width: "auto" }} checked={pub.enabled} onChange={(e) => run(async () => { await api(`/lost-found/settings${sq ? "?" + sq : ""}`, { method: "PUT", body: { enabled: e.target.checked }, locale }); })} />{t("تفعيل الرابط العام", "Enable the public link")}</label>
            {pub.enabled && pub.token && <p><bdi dir="ltr">{typeof window !== "undefined" ? `${window.location.origin}/lost-found/${pub.token}` : ""}</bdi> <button onClick={() => run(async () => { if (confirm(t("سيتوقف الرابط القديم. متابعة؟", "The old link will stop working. Continue?"))) await api(`/lost-found/settings${sq ? "?" + sq : ""}`, { method: "PUT", body: { regenerate: true }, locale }); })}>{t("رابط جديد", "New link")}</button></p>}
          </section>
          <section className="card" aria-labelledby="lf-h">
            <h3 id="lf-h">{t("من يدير المفقودات", "Who manages lost and found")}</h3>
            {handlers.map((h) => <label key={h.id} style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--text)" }}><input type="checkbox" style={{ width: "auto" }} checked={h.lostFoundHandler} onChange={(e) => run(async () => { await api(`/lost-found/handlers/${h.id}`, { method: "PUT", body: { enabled: e.target.checked }, locale }); })} />{h.name} <small>{h.email}</small></label>)}
          </section>
        </>)}
      </main>
    </>
  );
}
