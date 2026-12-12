import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { isOffline } from "../../src/lib/api";
import { fmtDate, t } from "../../src/lib/i18n";
import { useSession } from "../../src/session";
import { Btn, Card, H, Msg, P, Screen } from "../../src/ui";

type Item = { id: string; name: string; course: { code: string; name: string }; term: string };

export default function Courses() {
  const { client, cache } = useSession();
  const router = useRouter();
  const [items, setItems] = useState<Item[] | null>(null);
  const [stale, setStale] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    setErr(null);
    try { const r = await cache.load<{ items: Item[] }>("courses", () => client.request("/courses"), isOffline); setItems(r.data.items); setStale(r.stale ? r.at : null); } catch (x) { setErr((x as Error).message); }
  }, [client, cache]);
  useEffect(() => { void load(); }, [load]);
  return (
    <Screen>
      <Msg err={err} note={stale ? t(`نسخة محفوظة (${fmtDate(stale)}). لا يوجد اتصال.`, `Saved copy (${fmtDate(stale)}). You are offline.`) : null} />
      {items?.length === 0 && <Card><P>{t("لا توجد مقررات", "No courses")}</P></Card>}
      {items?.map((c) => <Card key={c.id} label={c.course.name}><H>{c.course.name}</H><P sub>{c.course.code} | {c.name} | {c.term}</P><Btn title={t("فتح", "Open")} onPress={() => router.push(`/course/${c.id}`)} /></Card>)}
    </Screen>
  );
}
