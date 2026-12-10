"use client";
import { useCallback, useEffect, useState } from "react";
import { AdminNav, HelpTip, Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { can, useUserSession } from "@/lib/useUserSession";

type Year = { id: string; name: string; startsOn: string; endsOn: string; isCurrent: boolean; terms: { id: string; name: string }[] };
type Unit = { id: string; name: string; kind: string; parentId: string | null; schoolId: string };
type Course = { id: string; code: string; name: string; creditHours: number | null; schoolId: string };
type Section = { id: string; name: string; kind: string; capacity: number | null; course: { code: string; name: string }; term: { name: string }; staff: { role: string; user: { name: string } }[]; _count: { enrollments: number } };
type School = { id: string; name: string };
type Tab = "years" | "units" | "courses" | "sections";

export default function Academic() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const [tab, setTab] = useState<Tab>("sections");
  const [years, setYears] = useState<Year[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [schools, setSchools] = useState<School[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [y, setY] = useState({ name: "", startsOn: "", endsOn: "", isCurrent: true });
  const [tm, setTm] = useState({ yearId: "", name: "", startsOn: "", endsOn: "" });
  const [u, setU] = useState({ name: "", kind: "grade", parentId: "", schoolId: "" });
  const [c, setC] = useState({ code: "", name: "", creditHours: "", schoolId: "" });
  const [sc, setSc] = useState({ courseId: "", termId: "", name: "", kind: "class", parentId: "", capacity: "", schoolId: "" });
  const [preset, setPreset] = useState<{ presets: string[]; pick: string }>({ presets: [], pick: "" });

  const load = useCallback(async () => {
    setErr(null);
    try {
      const [yy, uu, cc, ss] = await Promise.all([api("/admin/academic/years", { locale }), api("/admin/academic/units", { locale }), api("/admin/academic/courses", { locale }), api("/admin/academic/sections", { locale })]);
      setYears(yy.items); setUnits(uu.items); setCourses(cc.items); setSections(ss.items);
      try { setSchools((await api("/admin/schools", { locale })).items); } catch { setSchools([]); }
      try { const p = await api("/admin/academic/presets", { locale }); setPreset((x) => ({ ...x, presets: Object.keys(p) })); } catch { /* مدير الفرع */ }
    } catch (x: any) { setErr(x.message); }
  }, [locale]);
  useEffect(() => { if (ready) void load(); }, [ready, load]);
  if (!ready || !me) return null;

  const manage = can(me, "academic.manage");
  const submit = (fn: () => Promise<void>) => async (e: React.FormEvent) => { e.preventDefault(); setErr(null); setOk(null); try { await fn(); await load(); } catch (x: any) { setErr(x.message); } };
  const schoolField = (v: string, on: (s: string) => void) => schools.length > 1 && (
    <div><label>{t("الفرع", "Branch")}</label><select value={v} onChange={(e) => on(e.target.value)}><option value="">{t("اختر", "Choose")}</option>{schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>);
  const sid = (v: string) => v || (schools.length === 1 ? schools[0]!.id : undefined);
  const lectures = sections.filter((s) => s.kind === "lecture");
  const kindLabel = (k: string) => ({ class: t("فصل", "Class"), lecture: t("محاضرة", "Lecture"), tutorial: t("سكشن", "Tutorial"), lab: t("معمل", "Lab"), stage: t("مرحلة", "Stage"), grade: t("صف", "Grade"), faculty: t("كلية", "Faculty"), department: t("قسم", "Department"), program: t("برنامج", "Program"), level: t("مستوى", "Level") } as Record<string, string>)[k] ?? k;
  const roleLabel = (r: string) => ({ teacher: t("معلم", "Teacher"), lecturer: t("محاضر", "Lecturer"), ta: t("معيد", "TA"), coordinator: t("منسق", "Coordinator") } as Record<string, string>)[r] ?? r;

  return (
    <>
      <TopBar title={t("الهيكل الأكاديمي", "Academic structure")} />
      <main className="container">
        <AdminNav permissions={me.permissions} />
        <div className="tabs" role="tablist">
          {([["sections", "الشعب", "Sections"], ["courses", "المقررات", "Courses"], ["units", "الوحدات", "Units"], ["years", "السنوات والفصول", "Years and terms"]] as [Tab, string, string][]).map(([k, ar, en]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{t(ar, en)}</button>))}
        </div>
        <Msg err={err} ok={ok} />

        {tab === "years" && (<>
          {manage && !me.schoolId && (<>
            <form className="card" onSubmit={submit(async () => { await api("/admin/academic/years", { body: y, locale }); setOk(t("تمت الإضافة", "Added")); })}>
              <h3>{t("سنة دراسية", "Academic year")} <HelpTip>{t("السنة الحالية واحدة فقط. الفصل الدراسي (الترم) يجب أن يقع داخل السنة.", "Only one year is current. A term must fall inside its year.")}</HelpTip></h3>
              <div className="grid2">
                <div><label htmlFor="yn">{t("الاسم", "Name")}</label><input id="yn" required value={y.name} onChange={(e) => setY({ ...y, name: e.target.value })} placeholder="2026/2027" /></div>
                <div><label htmlFor="ys">{t("البداية", "Start")}</label><input id="ys" type="date" required value={y.startsOn} onChange={(e) => setY({ ...y, startsOn: e.target.value })} /></div>
                <div><label htmlFor="ye">{t("النهاية", "End")}</label><input id="ye" type="date" required value={y.endsOn} onChange={(e) => setY({ ...y, endsOn: e.target.value })} /></div>
              </div>
              <p><button className="primary">{t("إضافة", "Add")}</button></p>
            </form>
            <form className="card" onSubmit={submit(async () => { await api("/admin/academic/terms", { body: tm, locale }); setOk(t("تمت الإضافة", "Added")); })}>
              <h3>{t("فصل دراسي", "Term")}</h3>
              <div className="grid2">
                <div><label htmlFor="ty">{t("السنة", "Year")}</label><select id="ty" required value={tm.yearId} onChange={(e) => setTm({ ...tm, yearId: e.target.value })}><option value="">{t("اختر", "Choose")}</option>{years.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
                <div><label htmlFor="tn">{t("الاسم", "Name")}</label><input id="tn" required value={tm.name} onChange={(e) => setTm({ ...tm, name: e.target.value })} /></div>
                <div><label htmlFor="ts">{t("البداية", "Start")}</label><input id="ts" type="date" required value={tm.startsOn} onChange={(e) => setTm({ ...tm, startsOn: e.target.value })} /></div>
                <div><label htmlFor="te">{t("النهاية", "End")}</label><input id="te" type="date" required value={tm.endsOn} onChange={(e) => setTm({ ...tm, endsOn: e.target.value })} /></div>
              </div>
              <p><button className="primary">{t("إضافة", "Add")}</button></p>
            </form></>)}
          <div className="card table-wrap"><table>
            <thead><tr><th>{t("السنة", "Year")}</th><th>{t("من", "From")}</th><th>{t("إلى", "To")}</th><th>{t("الفصول", "Terms")}</th></tr></thead>
            <tbody>{years.map((x) => <tr key={x.id}><td>{x.name} {x.isCurrent && <b>({t("حالية", "current")})</b>}</td><td dir="ltr">{x.startsOn.slice(0, 10)}</td><td dir="ltr">{x.endsOn.slice(0, 10)}</td><td>{x.terms.map((tt) => tt.name).join("، ")}</td></tr>)}</tbody></table></div>
        </>)}

        {tab === "units" && (<>
          {manage && (<>
            {preset.presets.length > 0 && (
              <form className="card row" onSubmit={submit(async () => { const r = await api("/admin/academic/units/from-preset", { body: { preset: preset.pick, schoolId: sid("") }, locale }); setOk(t(`تم إنشاء ${r.created} وحدة`, `Created ${r.created} units`)); })}>
                <select aria-label={t("القالب", "Preset")} required value={preset.pick} onChange={(e) => setPreset({ ...preset, pick: e.target.value })}><option value="">{t("قالب جاهز للصفوف", "Grades preset")}</option>{preset.presets.map((p) => <option key={p}>{p}</option>)}</select>
                <button className="primary">{t("تطبيق", "Apply")}</button>
                <HelpTip>{t("القوالب يحدّدها مالك المنصة من إعدادات المنصة.", "Presets are defined by the platform owner in platform settings.")}</HelpTip>
              </form>)}
            <form className="card" onSubmit={submit(async () => { await api("/admin/academic/units", { body: { ...u, parentId: u.parentId || null, schoolId: sid(u.schoolId) }, locale }); setU({ ...u, name: "" }); })}>
              <h3>{t("وحدة جديدة", "New unit")}</h3>
              <div className="grid2">
                {schoolField(u.schoolId, (s) => setU({ ...u, schoolId: s }))}
                <div><label htmlFor="un">{t("الاسم", "Name")}</label><input id="un" required value={u.name} onChange={(e) => setU({ ...u, name: e.target.value })} /></div>
                <div><label htmlFor="uk">{t("النوع", "Kind")}</label><select id="uk" value={u.kind} onChange={(e) => setU({ ...u, kind: e.target.value })}>{["stage", "grade", "faculty", "department", "program", "level"].map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}</select></div>
                <div><label htmlFor="up">{t("تتبع", "Parent")}</label><select id="up" value={u.parentId} onChange={(e) => setU({ ...u, parentId: e.target.value })}><option value="">-</option>{units.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
              </div>
              <p><button className="primary">{t("إضافة", "Add")}</button></p>
            </form></>)}
          <div className="card"><ul>{units.map((x) => <li key={x.id} style={{ marginInlineStart: x.parentId ? 24 : 0 }}>{x.name} <small>({kindLabel(x.kind)})</small></li>)}</ul></div>
        </>)}

        {tab === "courses" && (<>
          {manage && (
            <form className="card" onSubmit={submit(async () => { await api("/admin/academic/courses", { body: { code: c.code, name: c.name, creditHours: c.creditHours ? Number(c.creditHours) : null, schoolId: sid(c.schoolId) }, locale }); setC({ ...c, code: "", name: "", creditHours: "" }); })}>
              <h3>{t("مقرر أو مادة", "Course or subject")}</h3>
              <div className="grid2">
                {schoolField(c.schoolId, (s) => setC({ ...c, schoolId: s }))}
                <div><label htmlFor="cc">{t("الكود", "Code")}</label><input id="cc" dir="ltr" required value={c.code} onChange={(e) => setC({ ...c, code: e.target.value })} /></div>
                <div><label htmlFor="cn">{t("الاسم", "Name")}</label><input id="cn" required minLength={2} value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} /></div>
                <div><label htmlFor="ch">{t("الساعات المعتمدة", "Credit hours")}</label><input id="ch" inputMode="numeric" value={c.creditHours} onChange={(e) => setC({ ...c, creditHours: e.target.value })} /></div>
              </div>
              <p><button className="primary">{t("إضافة", "Add")}</button></p>
            </form>)}
          <div className="card table-wrap"><table><thead><tr><th>{t("الكود", "Code")}</th><th>{t("الاسم", "Name")}</th><th>{t("الساعات", "Credits")}</th></tr></thead>
            <tbody>{courses.map((x) => <tr key={x.id}><td dir="ltr">{x.code}</td><td>{x.name}</td><td>{x.creditHours ?? "-"}</td></tr>)}</tbody></table></div>
        </>)}

        {tab === "sections" && (<>
          {manage && (
            <form className="card" onSubmit={submit(async () => { await api("/admin/academic/sections", { body: { courseId: sc.courseId, termId: sc.termId, name: sc.name, kind: sc.kind, parentId: sc.parentId || null, capacity: sc.capacity ? Number(sc.capacity) : null, schoolId: sid(sc.schoolId) }, locale }); setSc({ ...sc, name: "", capacity: "" }); })}>
              <h3>{t("شعبة جديدة", "New section")} <HelpTip>{t("في الجامعة: أنشئ المحاضرة أولًا ثم السكاشن والمعامل وحدّد المحاضرة كشعبة أم. تعيين المعلمين والمعيدين من ملف الشعب.", "In a university: create the lecture first, then tutorials and labs with the lecture as parent. Assign staff through the sections file.")}</HelpTip></h3>
              <div className="grid2">
                {schoolField(sc.schoolId, (s) => setSc({ ...sc, schoolId: s }))}
                <div><label htmlFor="sco">{t("المقرر", "Course")}</label><select id="sco" required value={sc.courseId} onChange={(e) => setSc({ ...sc, courseId: e.target.value })}><option value="">{t("اختر", "Choose")}</option>{courses.map((x) => <option key={x.id} value={x.id}>{x.code} {x.name}</option>)}</select></div>
                <div><label htmlFor="sct">{t("الفصل الدراسي", "Term")}</label><select id="sct" required value={sc.termId} onChange={(e) => setSc({ ...sc, termId: e.target.value })}><option value="">{t("اختر", "Choose")}</option>{years.flatMap((x) => x.terms.map((tt) => <option key={tt.id} value={tt.id}>{x.name} - {tt.name}</option>))}</select></div>
                <div><label htmlFor="scn">{t("اسم الشعبة", "Section name")}</label><input id="scn" required value={sc.name} onChange={(e) => setSc({ ...sc, name: e.target.value })} /></div>
                <div><label htmlFor="sck">{t("النوع", "Kind")}</label><select id="sck" value={sc.kind} onChange={(e) => setSc({ ...sc, kind: e.target.value })}>{["class", "lecture", "tutorial", "lab"].map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}</select></div>
                {["tutorial", "lab"].includes(sc.kind) && <div><label htmlFor="scp">{t("المحاضرة (الشعبة الأم)", "Lecture (parent section)")}</label><select id="scp" required value={sc.parentId} onChange={(e) => setSc({ ...sc, parentId: e.target.value })}><option value="">{t("اختر", "Choose")}</option>{lectures.filter((l) => !sc.courseId || courses.find((x) => x.id === sc.courseId)?.code === l.course.code).map((l) => <option key={l.id} value={l.id}>{l.course.code} {l.name}</option>)}</select></div>}
                <div><label htmlFor="scc">{t("السعة", "Capacity")}</label><input id="scc" inputMode="numeric" value={sc.capacity} onChange={(e) => setSc({ ...sc, capacity: e.target.value })} /></div>
              </div>
              <p><button className="primary">{t("إضافة", "Add")}</button></p>
            </form>)}
          <div className="card table-wrap"><table>
            <thead><tr><th>{t("المقرر", "Course")}</th><th>{t("الشعبة", "Section")}</th><th>{t("النوع", "Kind")}</th><th>{t("الفصل الدراسي", "Term")}</th><th>{t("هيئة التدريس", "Staff")}</th><th>{t("المسجلون", "Enrolled")}</th></tr></thead>
            <tbody>{sections.map((s) => (
              <tr key={s.id}><td>{s.course.code} {s.course.name}</td><td>{s.name}</td><td>{kindLabel(s.kind)}</td><td>{s.term.name}</td>
                <td>{s.staff.map((p) => `${p.user.name} (${roleLabel(p.role)})`).join("، ") || "-"}</td><td>{s._count.enrollments}{s.capacity ? ` / ${s.capacity}` : ""}</td></tr>))}</tbody></table></div>
        </>)}
      </main>
    </>
  );
}
