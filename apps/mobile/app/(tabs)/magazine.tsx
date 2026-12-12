import * as Linking from "expo-linking";
import { useCallback, useEffect, useState } from "react";
import { isOffline } from "../../src/lib/api";
import { fmtDate, t } from "../../src/lib/i18n";
import { useSession } from "../../src/session";
import { Btn, Card, H, Msg, P, Screen } from "../../src/ui";
import { FileImage } from "../../src/ui/FileImage";

type Post = { id: string; title: string; body: string; kind: string; customKind: string | null; tags: string[]; byline: string | null; emoji: string | null; mediaFileIds: string[]; linkUrl: string | null; publishedAt: string | null };
const KINDS: Record<string, [string, string]> = { news: ["خبر", "News"], event: ["فعالية", "Event"], competition: ["مسابقة", "Competition"], honor: ["تكريم", "Honor"], other: ["أخرى", "Other"] };

// قراءة المجلة. الكتابة والنشر من الموقع حاليًا.
export default function Magazine() {
  const { client, cache } = useSession();
  const [posts, setPosts] = useState<Post[]>([]);
  const [stale, setStale] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    setErr(null);
    try { const r = await cache.load<{ items: Post[] }>("magazine", () => client.request("/magazine"), isOffline); setPosts(r.data.items.filter((p: any) => p.status !== "draft")); setStale(r.stale ? r.at : null); } catch (x) { setErr((x as Error).message); }
  }, [client, cache]);
  useEffect(() => { void load(); }, [load]);
  return (
    <Screen>
      <Msg err={err} note={stale ? t("نسخة محفوظة. لا يوجد اتصال.", "Saved copy. You are offline.") : null} />
      {posts.length === 0 && <Card><P>{t("لا توجد منشورات", "No posts")}</P></Card>}
      {posts.map((p) => (
        <Card key={p.id} label={p.title}>
          <H>{p.emoji} {p.title}</H>
          <P sub>{[p.kind === "other" && p.customKind ? p.customKind : t(...(KINDS[p.kind] ?? KINDS.other!)), p.byline, p.publishedAt && fmtDate(p.publishedAt)].filter(Boolean).join(" | ")}</P>
          <P>{p.body}</P>
          {p.mediaFileIds.map((id) => <FileImage key={id} id={id} alt={p.title} onVideo={(u) => Linking.openURL(u)} />)}
          {p.linkUrl && /^https?:\/\//i.test(p.linkUrl) && <Btn title={t("فتح الرابط", "Open link")} onPress={() => Linking.openURL(p.linkUrl!)} />}
        </Card>))}
    </Screen>
  );
}
