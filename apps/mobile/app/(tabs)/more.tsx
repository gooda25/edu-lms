import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { isOffline } from "../../src/lib/api";
import { fmtDate, t } from "../../src/lib/i18n";
import { useSession } from "../../src/session";
import { unregisterPush } from "../../src/push";
import { Btn, Card, H, Msg, P, Screen } from "../../src/ui";

type N = { id: string; title: string; body: string; createdAt: string; readAt: string | null };

export default function More() {
  const { client, cache, locale, changeLocale, signedOut } = useSession();
  const router = useRouter();
  const [items, setItems] = useState<N[]>([]);
  const [stale, setStale] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { cache.load<{ items: N[] }>("notifications", () => client.request("/me/notifications?take=20"), isOffline).then((r) => { setItems(r.data.items); setStale(r.stale); }).catch((x) => setErr(x.message)); }, [client, cache]);
  const out = async () => { await unregisterPush(client); await client.logout(); signedOut(); router.replace("/login"); };
  return (
    <Screen>
      <Msg err={err} note={stale ? t("نسخة محفوظة. لا يوجد اتصال.", "Saved copy. You are offline.") : null} />
      <Card>
        <H>{t("الإشعارات", "Notifications")}</H>
        {items.length === 0 ? <P sub>{t("لا توجد إشعارات", "No notifications")}</P> : items.map((n) => <Card key={n.id}><P>{n.readAt ? "" : "● "}{n.title}: {n.body}</P><P sub>{fmtDate(n.createdAt)}</P></Card>)}
      </Card>
      <Card>
        <H>{t("الإعدادات", "Settings")}</H>
        <Btn title={locale === "ar" ? "English" : "عربي"} onPress={() => changeLocale(locale === "ar" ? "en" : "ar")} />
        <Btn danger title={t("تسجيل الخروج", "Sign out")} onPress={out} />
        <P sub>{t("الإصدار", "Version")} {Constants.expoConfig?.version}</P>
      </Card>
    </Screen>
  );
}
