import { useCallback, useEffect, useState } from "react";
import { RefreshControl } from "react-native";
import { isOffline } from "../../src/lib/api";
import { fmtDate, t } from "../../src/lib/i18n";
import { useSession } from "../../src/session";
import { Btn, Card, H, Msg, P, Screen } from "../../src/ui";

type Summary = { overdue: { id: string; title: string; course: string; dueAt: string }[]; upcoming: { type: string; id: string; title: string; course: string; at: string }[]; attendance?: { present: number; absent: number; late: number; excused: number; recent: { date: string; status: string }[] } | null; recentGrades: { id: string; kind: string; title: string; course: string; score: string; maxPoints?: string; percent: number | null }[] };
type Rewards = { enabled: boolean; total: number; badges: { code: string; ar: string; en: string; descAr: string; descEn: string }[] };
type Kid = { id: string; name: string; consentRequired: boolean };

// الرئيسية: الطالب يشوف متأخره وقادمه ودرجاته ونقاطه، وولي الأمر يختار ابنه (بعد الموافقة)
export default function Home() {
  const { client, cache, me } = useSession();
  const [kids, setKids] = useState<Kid[]>([]);
  const [kid, setKid] = useState<string | null>(null);
  const [sum, setSum] = useState<Summary | null>(null);
  const [rw, setRw] = useState<Rewards | null>(null);
  const [stale, setStale] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const guardian = me?.kind === "guardian";

  const load = useCallback(async () => {
    setErr(null); setBusy(true);
    try {
      let target: string | null = kid;
      if (guardian) {
        const k = (await cache.load<{ items: Kid[] }>("children", () => client.request("/me/children"), isOffline)).data.items.filter((x) => !x.consentRequired);
        setKids(k); target = kid ?? k[0]?.id ?? null; setKid(target);
        if (!target) { setSum(null); return; }
      }
      const base = guardian ? `/me/children/${target}` : "/me";
      const s = await cache.load<Summary>(`summary:${target ?? "me"}`, () => client.request(`${base}/summary`), isOffline);
      setSum(s.data); setStale(s.stale ? s.at : null);
      setRw((await cache.load<Rewards>(`rewards:${target ?? "me"}`, () => client.request(`${base}/rewards`), isOffline).catch(() => ({ data: null }))).data as Rewards | null);
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }, [client, cache, guardian, kid]);
  useEffect(() => { if (me && me.kind !== "teacher" && me.kind !== "staff") void load(); }, [me, load]);

  if (me && (me.kind === "teacher" || me.kind === "staff")) return <Screen><Card><H>{t("مرحبًا", "Welcome")}</H><P sub>{t("استخدم تبويب المقررات.", "Use the Courses tab.")}</P></Card></Screen>;
  return (
    <Screen>
      {busy && <RefreshControl refreshing />}
      <Msg err={err} note={stale ? t(`نسخة محفوظة (${fmtDate(stale)}). لا يوجد اتصال.`, `Saved copy (${fmtDate(stale)}). You are offline.`) : null} />
      {guardian && kids.length > 1 && <Card>{kids.map((k) => <Btn key={k.id} primary={k.id === kid} title={k.name} onPress={() => setKid(k.id)} />)}</Card>}
      {guardian && kids.length === 0 && <Card><P>{t("لا يوجد أبناء مفعّلون. وافق على معالجة البيانات من الموقع.", "No active children. Give data consent on the website.")}</P></Card>}
      {rw?.enabled && <Card label={t("النقاط والشارات", "Points and badges")}><H>{t("النقاط والشارات", "Points and badges")}</H><P>{rw.total} {t("نقطة", "points")}</P>{rw.badges.map((b) => <P key={b.code}>{t(b.ar, b.en)}: {t(b.descAr, b.descEn)}</P>)}</Card>}
      {sum && (<>
        <Card><H>{t(`متأخر (${sum.overdue.length})`, `Overdue (${sum.overdue.length})`)}</H>{sum.overdue.length === 0 ? <P sub>{t("لا شيء متأخر", "Nothing overdue")}</P> : sum.overdue.map((a) => <P key={a.id}>{a.title} ({a.course}) {fmtDate(a.dueAt)}</P>)}</Card>
        <Card><H>{t(`قادم خلال أسبوع (${sum.upcoming.length})`, `Due this week (${sum.upcoming.length})`)}</H>{sum.upcoming.length === 0 ? <P sub>{t("لا شيء قادم", "Nothing coming up")}</P> : sum.upcoming.map((a) => <P key={a.type + a.id}>{a.title} ({a.course}) {fmtDate(a.at)}</P>)}</Card>
        {sum.attendance && <Card label={t("الحضور", "Attendance")}><H>{t("الحضور آخر 30 يومًا", "Attendance, last 30 days")}</H><P>{t(`حضور ${sum.attendance.present} | غياب ${sum.attendance.absent} | تأخر ${sum.attendance.late} | بعذر ${sum.attendance.excused}`, `Present ${sum.attendance.present} | Absent ${sum.attendance.absent} | Late ${sum.attendance.late} | Excused ${sum.attendance.excused}`)}</P>{sum.attendance.recent.map((r) => <P key={r.date + r.status} sub>{r.date}: {r.status === "absent" ? t("غياب", "Absent") : r.status === "late" ? t("تأخر", "Late") : t("بعذر", "Excused")}</P>)}</Card>}
        <Card><H>{t("آخر الدرجات", "Recent grades")}</H>{sum.recentGrades.length === 0 ? <P sub>{t("لا درجات جديدة", "No new grades")}</P> : sum.recentGrades.map((g) => <P key={g.kind + g.id}>{g.title} ({g.course}): {g.score}{g.maxPoints ? ` / ${g.maxPoints}` : ""}{g.percent !== null ? ` (${g.percent}%)` : ""}</P>)}</Card>
      </>)}
      <Btn title={t("تحديث", "Refresh")} onPress={load} />
    </Screen>
  );
}
