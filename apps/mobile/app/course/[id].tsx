import { Stack, useLocalSearchParams } from "expo-router";
import * as Linking from "expo-linking";
import { useCallback, useEffect, useState } from "react";
import { isOffline } from "../../src/lib/api";
import { fmtDate, t } from "../../src/lib/i18n";
import { useSession } from "../../src/session";
import { Btn, Card, H, Msg, P, Screen } from "../../src/ui";

type Lesson = { id: string; title: string; kind: string; body: string | null; url: string | null; completed?: boolean };
type Info = { name: string; course: { name: string }; modules: { id: string; title: string; lessons: Lesson[] }[]; progress?: { total: number; completed: number } | null };
type Tab = "content" | "assignments" | "grades" | "news";

// شاشة المقرر: المحتوى النصي بيتحفظ للقراءة بدون إنترنت. التسليم والاختبارات من الموقع حاليًا.
export default function Course() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { client, cache, me } = useSession();
  const [tab, setTab] = useState<Tab>("content");
  const [info, setInfo] = useState<Info | null>(null);
  const [list, setList] = useState<any[]>([]);
  const [grades, setGrades] = useState<any | null>(null);
  const [stale, setStale] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const student = me?.kind === "student";

  const load = useCallback(async () => {
    setErr(null);
    try {
      if (tab === "content") { const r = await cache.load<Info>(`course:${id}`, () => client.request(`/courses/${id}`), isOffline); setInfo(r.data); setStale(r.stale ? r.at : null); }
      if (tab === "assignments") { const r = await cache.load<{ items: any[] }>(`asg:${id}`, () => client.request(`/courses/${id}/assignments`), isOffline); setList(r.data.items); setStale(r.stale ? r.at : null); }
      if (tab === "news") { const r = await cache.load<{ items: any[] }>(`news:${id}`, () => client.request(`/courses/${id}/announcements`), isOffline); setList(r.data.items); setStale(r.stale ? r.at : null); }
      if (tab === "grades" && student) { const r = await cache.load<any>(`grades:${id}`, () => client.request(`/courses/${id}/my-grades`), isOffline); setGrades(r.data); setStale(r.stale ? r.at : null); }
    } catch (x) { setErr((x as Error).message); }
  }, [client, cache, id, tab, student]);
  useEffect(() => { void load(); }, [load]);

  const tabs: [Tab, string, string][] = [["content", "المحتوى", "Content"], ["assignments", "التكليفات", "Assignments"], ...(student ? ([["grades", "الدرجات", "Grades"]] as [Tab, string, string][]) : []), ["news", "الإعلانات", "News"]];
  const complete = async (l: Lesson) => { try { await client.request(`/courses/lessons/${l.id}/complete`, { body: { done: !l.completed } }); await load(); } catch (x) { setErr((x as Error).message); } };

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: info ? info.course.name : t("المقرر", "Course") }} />
      <Card>{tabs.map(([k, ar, en]) => <Btn key={k} primary={tab === k} title={t(ar, en)} onPress={() => setTab(k)} />)}</Card>
      <Msg err={err} note={stale ? t(`نسخة محفوظة (${fmtDate(stale)}). لا يوجد اتصال.`, `Saved copy (${fmtDate(stale)}). You are offline.`) : null} />
      {tab === "content" && info && (<>
        {info.progress && <P sub>{t(`أنجزت ${info.progress.completed} من ${info.progress.total} درسًا`, `${info.progress.completed} of ${info.progress.total} lessons done`)}</P>}
        {info.modules.map((m) => <Card key={m.id}><H>{m.title}</H>{m.lessons.map((l) => (
          <Card key={l.id} label={l.title}>
            <P>{l.completed ? "✓ " : ""}{l.title}</P>
            {l.kind === "text" && l.body && <Btn title={open === l.id ? t("إخفاء", "Hide") : t("قراءة", "Read")} onPress={() => setOpen(open === l.id ? null : l.id)} />}
            {open === l.id && l.body && <P>{l.body}</P>}
            {l.kind === "link" && l.url && <Btn title={t("فتح الرابط", "Open link")} onPress={() => Linking.openURL(l.url!)} />}
            {student && <Btn title={l.completed ? t("إلغاء الإنجاز", "Mark undone") : t("تم", "Done")} onPress={() => complete(l)} />}
          </Card>))}</Card>)}
      </>)}
      {tab === "assignments" && (list.length === 0 ? <Card><P>{t("لا توجد تكليفات", "No assignments")}</P></Card> : list.map((a) => <Card key={a.id}><H>{a.title}</H><P sub>{t("الدرجة", "Points")}: {a.maxPoints} | {t("الموعد", "Due")}: {a.dueAt ? fmtDate(a.dueAt) : "-"}</P>{a.mySubmission && <P>{a.mySubmission.graded ? `${t("الدرجة", "Grade")}: ${a.mySubmission.score}` : t("تم التسليم", "Submitted")}</P>}</Card>))}
      {tab === "news" && (list.length === 0 ? <Card><P>{t("لا توجد إعلانات", "No announcements")}</P></Card> : list.map((a) => <Card key={a.id}><H>{a.title}</H><P>{a.body}</P><P sub>{fmtDate(a.createdAt)}</P></Card>))}
      {tab === "grades" && grades && (<Card>{(grades.items ?? []).map((g: any) => <P key={g.key}>{g.title}: {g.score ?? "-"} / {g.maxPoints}</P>)}{grades.total && <P>{t("الإجمالي", "Total")}: {grades.total.percent ?? "-"}%</P>}</Card>)}
    </Screen>
  );
}
