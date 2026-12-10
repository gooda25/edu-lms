"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Msg, TopBar } from "@/components";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { useUserSession } from "@/lib/useUserSession";

type Item = { id: string; name: string; kind: string; course: { code: string; name: string }; term: string };
type Cal = { type: string; at: string; title: string; section: string; course: string; sectionId: string };

export default function Courses() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const [items, setItems] = useState<Item[] | null>(null);
  const [cal, setCal] = useState<Cal[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    api("/courses", { locale }).then((r) => setItems(r.items)).catch((x) => setErr(x.message));
    api("/me/calendar?days=30", { locale }).then((r) => setCal(r.items ?? [])).catch(() => {});
  }, [ready, locale]);
  if (!ready || !me) return null;
  const label = (k: string) => ({ assignment_due: t("موعد تسليم", "Due"), quiz_opens: t("يفتح الاختبار", "Quiz opens"), quiz_closes: t("يغلق الاختبار", "Quiz closes") } as Record<string, string>)[k] ?? k;
  return (
    <>
      <TopBar title={t("مقرراتي", "My courses")} />
      <main className="container">
        <Msg err={err} ok={null} />
        {items?.length === 0 && <div className="card">{t("لا توجد مقررات", "No courses")}</div>}
        {items?.map((s) => <Link key={s.id} href={`/courses/${s.id}`} className="card" style={{ display: "block" }}><b>{s.course.name}</b> <small>({s.course.code})</small><br /><small>{s.name} - {s.term}</small></Link>)}
        {cal.length > 0 && (
          <div className="card"><h3>{t("المواعيد القادمة", "Upcoming")}</h3>
            <ul>{cal.map((e, i) => <li key={i}>{new Date(e.at).toLocaleString(locale)}: {label(e.type)} - {e.title} <small>({e.course})</small></li>)}</ul></div>)}
      </main>
    </>
  );
}
