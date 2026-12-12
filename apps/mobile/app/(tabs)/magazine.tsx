import * as Linking from "expo-linking";
import { useCallback, useEffect, useState } from "react";
import { isOffline } from "../../src/lib/api";
import { uploadChunked } from "../../src/lib/upload";
import { pickPhoto, type Picked } from "../../src/ui/pickPhoto";
import { fmtDate, t } from "../../src/lib/i18n";
import { useSession } from "../../src/session";
import { Btn, Card, Field, H, Msg, P, Screen } from "../../src/ui";
import { FileImage } from "../../src/ui/FileImage";

type Post = { status?: string; id: string; title: string; body: string; kind: string; customKind: string | null; tags: string[]; byline: string | null; emoji: string | null; mediaFileIds: string[]; linkUrl: string | null; publishedAt: string | null };
const KINDS: Record<string, [string, string]> = { news: ["خبر", "News"], event: ["فعالية", "Event"], competition: ["مسابقة", "Competition"], honor: ["تكريم", "Honor"], other: ["أخرى", "Other"] };

// قراءة المجلة. الكتابة والنشر من الموقع حاليًا.
export default function Magazine() {
  const { client, cache } = useSession();
  const [posts, setPosts] = useState<Post[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [nf, setNf] = useState({ title: "", body: "", kind: "news" });
  const [photos, setPhotos] = useState<Picked[]>([]);
  const [ok, setOk] = useState<string | null>(null);
  const [stale, setStale] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    setErr(null);
    try { const r = await cache.load<{ items: Post[] }>("magazine", () => client.request("/magazine"), isOffline); setCanEdit(!!(r.data as any).canEdit); setPosts((r.data as any).canEdit ? r.data.items : r.data.items.filter((p: any) => p.status !== "draft")); setStale(r.stale ? r.at : null); } catch (x) { setErr((x as Error).message); }
  }, [client, cache]);
  useEffect(() => { void load(); }, [load]);
  const save = async (status: "draft" | "published") => {
    setErr(null); setOk(null);
    try {
      const ids: string[] = []; for (const ph of photos) ids.push(await uploadChunked(client, ph.data, { filename: ph.name, purpose: "magazine" }));
      await client.request("/magazine", { body: { title: nf.title, body: nf.body, kind: nf.kind, status, mediaFileIds: ids } });
      setNf({ title: "", body: "", kind: "news" }); setPhotos([]); setOk(status === "published" ? t("تم النشر", "Published") : t("حُفظت المسودة", "Draft saved")); await load();
    } catch (x) { setErr(isOffline(x) ? t("النشر يحتاج اتصالًا بالإنترنت", "Publishing needs an internet connection") : (x as Error).message); }
  };
  const setStatus = async (p: Post, status: "draft" | "published") => { try { await client.request(`/magazine/${p.id}`, { method: "PUT", body: { status } }); await load(); } catch (x) { setErr((x as Error).message); } };
  return (
    <Screen>
      <Msg ok={ok} note={stale ? t("نسخة محفوظة. لا يوجد اتصال.", "Saved copy. You are offline.") : null} />
      {canEdit && (
        <Card>
          <H>{t("خبر جديد", "New post")}</H>
          <Field label={t("العنوان", "Title")} value={nf.title} onChangeText={(v) => setNf({ ...nf, title: v })} />
          <Field label={t("النص", "Text")} value={nf.body} onChangeText={(v) => setNf({ ...nf, body: v })} multiline style={{ minHeight: 90 }} />
          {Object.entries(KINDS).map(([k, [ar, en]]) => <Btn key={k} primary={nf.kind === k} title={t(ar, en)} onPress={() => setNf({ ...nf, kind: k })} />)}
          {photos.map((ph, i) => <P key={i} sub>{ph.name}</P>)}
          <Btn title={t("إضافة صورة", "Add a photo")} disabled={photos.length >= 12} onPress={async () => { const ph = await pickPhoto(false); if (ph) setPhotos([...photos, ph]); }} />
          <Btn primary title={t("نشر", "Publish")} disabled={nf.title.trim().length < 2} onPress={() => save("published")} />
          <Btn title={t("حفظ كمسودة", "Save draft")} disabled={nf.title.trim().length < 2} onPress={() => save("draft")} />
        </Card>)}
      {posts.length === 0 && <Card><P>{t("لا توجد منشورات", "No posts")}</P></Card>}
      {posts.map((p) => (
        <Card key={p.id} label={p.title}>
          <H>{p.emoji} {p.title}</H>
          <P sub>{[p.kind === "other" && p.customKind ? p.customKind : t(...(KINDS[p.kind] ?? KINDS.other!)), p.byline, p.publishedAt && fmtDate(p.publishedAt)].filter(Boolean).join(" | ")}</P>
          <P>{p.body}</P>
          {p.mediaFileIds.map((id) => <FileImage key={id} id={id} alt={p.title} onVideo={(u) => Linking.openURL(u)} />)}
          {canEdit && <Btn title={p.status === "draft" ? t("نشر", "Publish") : t("إخفاء", "Unpublish")} onPress={() => setStatus(p, p.status === "draft" ? "published" : "draft")} />}
          {p.linkUrl && /^https?:\/\//i.test(p.linkUrl) && <Btn title={t("فتح الرابط", "Open link")} onPress={() => Linking.openURL(p.linkUrl!)} />}
        </Card>))}
    </Screen>
  );
}
