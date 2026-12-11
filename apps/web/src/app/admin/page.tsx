"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { setSession } from "@/lib/session";
import { AdminNav, HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { useSession } from "@/lib/useSession";

type U = { id: string; name: string; email: string; status: string; schoolId: string | null };
type S = { id: string; name: string };
const ROLE_LABELS: Record<string, [string, string]> = { school_admin: ["مدير فرع", "Branch admin"], org_admin: ["مدير مؤسسة", "Organization admin"] };

export default function Admin() {
  const { t, locale } = usePrefs();
  const router = useRouter();
  const session = useSession();
  const [tab, setTab] = useState<"users" | "schools" | "audit">("users");
  const [restoring, setRestoring] = useState(true);
  const [perms, setPerms] = useState<string[]>([]);
  const [kind, setKind] = useState("staff");
  const [audit, setAudit] = useState<{ id: string; at: string; action: string; actorId: string | null; targetType: string | null }[]>([]);

  const [users, setUsers] = useState<U[]>([]);
  const [schools, setSchools] = useState<S[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [nu, setNu] = useState({ name: "", email: "", roleKey: "school_admin", schoolId: "" });
  const [ns, setNs] = useState("");
  const [mySchool, setMySchool] = useState<string | null>(null); // مدير الفرع مينفعش ينشئ مستخدم مؤسسة

  const load = useCallback(async () => {
    try {
      const me = await api("/auth/me", { locale });
      setMySchool(me.schoolId);
      if (me.schoolId) setNu((n) => ({ ...n, schoolId: me.schoolId }));
      setUsers((await api("/admin/users", { locale })).items);
      try { setSchools((await api("/admin/schools", { locale })).items); } catch { setSchools([]); }
    } catch (x: any) { setErr(x.message); }
  }, [locale]);

  // بعد إعادة تحميل الصفحة: نستعيد الجلسة من كوكي الـrefresh قبل ما نحوّل للدخول
  useEffect(() => {
    if (session) { setRestoring(false); return; }
    api("/auth/refresh", { method: "POST", body: {}, locale })
      .then((r) => setSession({ kind: "user", token: r.accessToken }))
      .catch(() => router.replace("/login"))
      .finally(() => setRestoring(false));
  }, [session, router, locale]);
  useEffect(() => {
    if (session?.kind !== "user") return;
    api("/auth/me", { locale }).then((me) => { if (me.mustChangePassword) { router.replace("/change-password"); return; } if (["guardian", "student"].includes(me.kind)) { router.replace("/home"); return; } setPerms(me.permissions); setKind(me.kind); void load(); }).catch((x) => setErr(x.message));
  }, [session, locale, load]);
  useEffect(() => { if (tab === "audit" && session) api("/admin/audit", { locale }).then((r) => setAudit(r.items)).catch((x) => setErr(x.message)); }, [tab, session, locale]);
  if (restoring || session?.kind !== "user") return null;

  async function addUser(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setOk(null);
    try {
      const r = await api("/admin/users", { body: { name: nu.name, email: nu.email, roleKey: nu.roleKey, schoolId: nu.schoolId || null }, locale });
      setOk(t(`تم الإنشاء. كلمة المرور المؤقتة (تظهر مرة واحدة): ${r.initialPassword}`, `Created. Temporary password (shown once): ${r.initialPassword}`));
      setNu({ ...nu, name: "", email: "" }); void load();
    } catch (x: any) { setErr(x.message); }
  }
  // رابط دعوة لأول دخول: المستخدم يختار كلمة سره بنفسه. الرابط بيظهر مرة واحدة ويصلح لاستخدام واحد.
  async function invite(id: string) {
    setErr(null);
    try {
      const r = await api(`/admin/users/${id}/invite`, { body: { send: false }, locale });
      try { await navigator.clipboard.writeText(r.link); setOk(t("تم نسخ رابط الدعوة. أرسله للمستخدم (يعمل مرة واحدة).", "Invite link copied. Send it to the user (works once).")); }
      catch { setOk(t(`رابط الدعوة (يعمل مرة واحدة): ${r.link}`, `Invite link (works once): ${r.link}`)); }
    } catch (x: any) { setErr(x.message); }
  }
  async function suspend(id: string) {
    if (!confirm(t("إيقاف هذا المستخدم؟", "Suspend this user?"))) return;
    setErr(null);
    try { await api(`/admin/users/${id}/suspend`, { method: "POST", body: {}, locale }); void load(); } catch (x: any) { setErr(x.message); }
  }
  async function addSchool(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    try { await api("/admin/schools", { body: { name: ns }, locale }); setNs(""); void load(); } catch (x: any) { setErr(x.message); }
  }
  const schoolName = (id: string | null) => (id ? schools.find((s) => s.id === id)?.name ?? id : t("المؤسسة كلها", "Whole institution"));

  return (
    <>
      <TopBar title={t("لوحة الإدارة", "Admin")} />
      <main className="container">
        <AdminNav permissions={perms} />
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === "users"} onClick={() => setTab("users")}>{t("المستخدمون", "Users")}</button>
          <button role="tab" aria-selected={tab === "schools"} onClick={() => setTab("schools")}>{t("الفروع", "Branches")}</button>
          <button role="tab" aria-selected={tab === "audit"} onClick={() => setTab("audit")}>{t("سجل التدقيق", "Audit log")}</button>
        </div>
        <Msg err={err} ok={ok} />
        {tab === "users" && (<>
          <form className="card" onSubmit={addUser}>
            <h3>{t("مستخدم جديد", "New user")} <HelpTip>{t("تظهر كلمة المرور المؤقتة مرة واحدة فقط. سلّمها للمستخدم، وسيُطلب منه تغييرها.", "The temporary password is shown once. Hand it to the user.")}</HelpTip></h3>
            <div className="grid2">
              <div><label htmlFor="n">{t("الاسم", "Name")}</label><input id="n" required minLength={2} value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} /></div>
              <div><label htmlFor="e">{t("البريد الإلكتروني", "Email")}</label><input id="e" type="email" required value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} /></div>
              <div><label htmlFor="r">{t("الدور", "Role")}</label>
                <select id="r" value={nu.roleKey} onChange={(e) => setNu({ ...nu, roleKey: e.target.value })}>
                  {Object.entries(ROLE_LABELS).map(([k, [ar, en]]) => <option key={k} value={k}>{t(ar, en)}</option>)}
                </select></div>
              <div><label htmlFor="s">{t("الفرع", "Branch")}</label>
                <select id="s" value={nu.schoolId} onChange={(e) => setNu({ ...nu, schoolId: e.target.value })}>
                  {!mySchool && <option value="">{t("المؤسسة كلها", "Whole institution")}</option>}
                  {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select></div>
            </div>
            <p><button className="primary">{t("إنشاء", "Create")}</button></p>
          </form>
          <div className="card table-wrap"><table>
            <thead><tr><th>{t("الاسم", "Name")}</th><th>{t("البريد", "Email")}</th><th>{t("الفرع", "Branch")}</th><th>{t("الحالة", "Status")}</th><th /></tr></thead>
            <tbody>{users.map((u) => (
              <tr key={u.id}><td>{u.name}</td><td>{u.email}</td><td>{schoolName(u.schoolId)}</td>
                <td>{u.status === "active" ? t("نشط", "Active") : t("موقوف", "Suspended")}</td>
                <td>{u.status === "active" && <div className="row"><button onClick={() => invite(u.id)}>{t("رابط دعوة", "Invite link")}</button><button className="danger" onClick={() => suspend(u.id)}>{t("إيقاف", "Suspend")}</button></div>}</td></tr>
            ))}</tbody></table></div>
        </>)}
        {tab === "audit" && (
          <div className="card table-wrap"><table>
            <thead><tr><th>{t("الوقت", "Time")}</th><th>{t("الإجراء", "Action")}</th><th>{t("الهدف", "Target")}</th></tr></thead>
            <tbody>{audit.map((a) => <tr key={a.id}><td>{new Date(a.at).toLocaleString(locale)}</td><td dir="ltr">{a.action}</td><td dir="ltr">{a.targetType ?? "-"}</td></tr>)}</tbody></table></div>
        )}
        {tab === "schools" && (<>
          <form className="card row" onSubmit={addSchool}>
            <input aria-label={t("اسم الفرع", "Branch name")} placeholder={t("اسم الفرع", "Branch name")} required minLength={2} value={ns} onChange={(e) => setNs(e.target.value)} style={{ flex: 1 }} />
            <button className="primary">{t("إضافة فرع", "Add branch")}</button>
          </form>
          <div className="card"><ul>{schools.map((s) => <li key={s.id}>{s.name}</li>)}</ul></div>
        </>)}
      </main>
    </>
  );
}
