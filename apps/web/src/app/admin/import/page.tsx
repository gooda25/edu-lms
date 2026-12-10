"use client";
import { useState } from "react";
import { AdminNav, HelpTip, Msg, TopBar } from "@/components";
import { api, apiDownload, apiUpload, saveBlob, toCsv } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { useUserSession } from "@/lib/useUserSession";

type Err = { row: number; field: string; message: string };
type Preview = { valid: boolean; errors: Err[]; errorCount: number; summary: Record<string, number | string[]>; _status: number };
type Done = { created: Record<string, number>; credentials: { kind: string; name: string; email: string; password: string }[] };

const SUMMARY: Record<string, [string, string]> = {
  rows: ["عدد الصفوف", "Rows"], willCreate: ["سيتم إنشاء", "Will be created"], willUpdate: ["سيتم تحديث", "Will be updated"], unchanged: ["بدون تغيير", "Unchanged"],
  newGuardians: ["أولياء أمور جدد", "New guardians"], linkedExistingGuardians: ["أولياء أمور موجودون سيُربطون", "Existing guardians to link"],
  newUnits: ["صفوف جديدة", "New grades"], newCourses: ["مقررات جديدة", "New courses"], alreadyEnrolled: ["مسجلون بالفعل", "Already enrolled"],
};
const CREATED: Record<string, [string, string]> = {
  teachers: ["معلمون", "teachers"], students: ["طلاب", "students"], guardians: ["أولياء أمور", "guardians"], units: ["صفوف", "grades"], updated: ["محدّثون", "updated"],
  sections: ["شعب", "sections"], courses: ["مقررات", "courses"], enrollments: ["تسجيلات", "enrollments"],
};
const KINDS: [string, string, string][] = [["teachers", "المعلمون", "Teachers"], ["students", "الطلاب وأولياء الأمور", "Students and guardians"], ["sections", "الشعب", "Sections"], ["enrollments", "تسجيل الطلاب في الشعب", "Enrollments"]];

export default function Import() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const [kind, setKind] = useState("teachers");
  const [file, setFile] = useState<File | null>(null);
  const [createUnits, setCreateUnits] = useState(true);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!ready || !me) return null;

  const qs = (mode: string) => `mode=${mode}${kind === "students" && createUnits ? "&createMissingUnits=1" : ""}`;
  async function run(mode: "preview" | "commit") {
    if (!file) return;
    setErr(null); setBusy(true);
    try {
      const r = await apiUpload<any>(`/admin/import/${kind}?${qs(mode)}`, file, locale);
      if (mode === "preview" || r.error?.code === "import_validation_failed") { setPreview({ valid: r.valid ?? false, errors: r.errors ?? [], errorCount: r.errorCount ?? 0, summary: r.summary ?? {}, _status: r._status }); setDone(null); }
      else { setDone(r); setPreview(null); setFile(null); }
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }
  const downloadCreds = () => {
    if (!done) return;
    const rows = [["kind", "name", "email", "temporary_password"], ...done.credentials.map((c) => [c.kind, c.name, c.email, c.password])];
    saveBlob(new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }), `credentials-${kind}.csv`);
  };
  const label = (k: string) => { const r = KINDS.find((x) => x[0] === k)!; return t(r[1], r[2]); };

  return (
    <>
      <TopBar title={t("الاستيراد", "Import")} />
      <main className="container">
        <AdminNav permissions={me.permissions} />
        <Msg err={err} />
        <div className="card">
          <h3>{t("استيراد من ملف", "Import from a file")} <HelpTip>{t("الترتيب المقترح: المعلمون ثم الطلاب ثم الشعب ثم التسجيل. المعاينة لا تحفظ شيئًا، والحفظ يتم كله أو لا شيء.", "Suggested order: teachers, students, sections, enrollments. Preview saves nothing; saving is all or nothing.")}</HelpTip></h3>
          <div className="grid2">
            <div><label htmlFor="k">{t("نوع الملف", "File type")}</label>
              <select id="k" value={kind} onChange={(e) => { setKind(e.target.value); setPreview(null); setDone(null); }}>{KINDS.map(([k, ar, en]) => <option key={k} value={k}>{t(ar, en)}</option>)}</select></div>
            <div><label htmlFor="f">{t("الملف (CSV أو Excel)", "File (CSV or Excel)")}</label>
              <input id="f" type="file" accept=".csv,.xlsx" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); setDone(null); }} /></div>
          </div>
          {kind === "students" && <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><input type="checkbox" style={{ width: "auto" }} checked={createUnits} onChange={(e) => setCreateUnits(e.target.checked)} />{t("إنشاء الصفوف غير الموجودة", "Create missing grades")}</label>}
          <p className="row">
            <button onClick={() => apiDownload(`/admin/import/${kind}/template.csv`, `${kind}-template.csv`, locale).catch((x) => setErr(x.message))}>{t("تنزيل القالب", "Download template")}</button>
            <button className="primary" disabled={!file || busy} onClick={() => run("preview")}>{t("معاينة", "Preview")}</button>
            <button className="primary" disabled={!preview?.valid || busy} onClick={() => run("commit")}>{t("حفظ", "Save")}</button>
          </p>
        </div>

        {preview && (
          <div className="card">
            <h3>{preview.valid ? t("الملف سليم", "File is valid") : t(`يوجد ${preview.errorCount} خطأ`, `${preview.errorCount} errors found`)}</h3>
            <ul>{Object.entries(preview.summary).map(([k, v]) => <li key={k}>{SUMMARY[k] ? t(...SUMMARY[k]) : k}: {Array.isArray(v) ? (v.length ? v.join("، ") : "-") : v}</li>)}</ul>
            {!preview.valid && (
              <div className="table-wrap"><table>
                <thead><tr><th>{t("الصف", "Row")}</th><th>{t("الحقل", "Field")}</th><th>{t("المشكلة", "Problem")}</th></tr></thead>
                <tbody>{preview.errors.map((e, i) => <tr key={i}><td>{e.row}</td><td dir="ltr">{e.field}</td><td>{e.message}</td></tr>)}</tbody></table>
                {preview.errorCount > preview.errors.length && <p>{t(`تظهر أول ${preview.errors.length} خطأ فقط`, `Showing the first ${preview.errors.length} errors only`)}</p>}</div>
            )}
          </div>
        )}

        {done && (
          <div className="card">
            <div className="msg-ok" role="status">{t(`تم الحفظ: ${label(kind)}`, `Saved: ${label(kind)}`)} {Object.entries(done.created).map(([k, v]) => `${CREATED[k] ? t(...CREATED[k]) : k}: ${v}`).join("، ")}</div>
            {done.credentials.length > 0 && (<>
              <div className="msg-err" role="alert">{t("كلمات المرور المؤقتة تظهر الآن مرة واحدة فقط. نزّل الملف وسلّمه للمدرسة، ولن يمكن استرجاعها.", "Temporary passwords are shown once. Download the file now; they cannot be retrieved later.")}</div>
              <p><button className="primary" onClick={downloadCreds}>{t(`تنزيل بيانات الدخول (${done.credentials.length})`, `Download credentials (${done.credentials.length})`)}</button></p>
            </>)}
          </div>
        )}
      </main>
    </>
  );
}
