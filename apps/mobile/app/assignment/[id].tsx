import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { isOffline } from "../../src/lib/api";
import { fmtDate, t } from "../../src/lib/i18n";
import { uploadChunked } from "../../src/lib/upload";
import { useSession } from "../../src/session";
import { Btn, Card, Field, H, Msg, P, Screen } from "../../src/ui";
import { pickPhoto, type Picked } from "../../src/ui/pickPhoto";

type Mine = { assignment: { id: string; title: string; instructions: string | null; maxPoints: string; dueAt: string | null; submissionType: string; allowResubmit: boolean }; submissions: { id: string; attempt: number; text: string | null; submittedAt: string; late: boolean; score?: string; feedback?: string }[] };

// تسليم تكليف: نص وصورة. التسليم محتاج إنترنت (مفيش كتابة أوفلاين)، فلو الاتصال مقطوع بنقول كده بوضوح.
export default function Assignment() {
  const { id, sectionId } = useLocalSearchParams<{ id: string; sectionId: string }>();
  const { client, cache } = useSession();
  const [d, setD] = useState<Mine | null>(null);
  const [text, setText] = useState("");
  const [photos, setPhotos] = useState<Picked[]>([]);
  const [pct, setPct] = useState<number | null>(null);
  const [stale, setStale] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { const r = await cache.load<Mine>(`mine:${id}`, () => client.request(`/courses/assignments/${id}/mine`), isOffline); setD(r.data); setStale(r.stale); } catch (x) { setErr((x as Error).message); }
  }, [client, cache, id]);
  useEffect(() => { void load(); }, [load]);

  const submit = async () => {
    setErr(null); setOk(null); setPct(0);
    try {
      const fileIds: string[] = [];
      for (const p of photos) fileIds.push(await uploadChunked(client, p.data, { filename: p.name, purpose: "submission", sectionId }, setPct));
      await client.request(`/courses/assignments/${id}/submit`, { body: { text: text.trim() || undefined, fileIds } });
      setText(""); setPhotos([]); setOk(t("تم التسليم", "Submitted")); await load();
    } catch (x) { setErr(isOffline(x) ? t("التسليم يحتاج اتصالًا بالإنترنت. حاول عند عودة الاتصال.", "Submitting needs an internet connection. Try again when you are back online.") : (x as Error).message); } finally { setPct(null); }
  };
  const a = d?.assignment;
  const done = (d?.submissions.length ?? 0) > 0;
  const canSubmit = !!a && (!done || a.allowResubmit) && (text.trim().length > 0 || photos.length > 0);
  const textOk = a?.submissionType !== "file", fileOk = a?.submissionType !== "text";
  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: a?.title ?? t("التكليف", "Assignment") }} />
      <Msg err={err} ok={ok} note={stale ? t("نسخة محفوظة. لا يوجد اتصال.", "Saved copy. You are offline.") : null} />
      {a && <Card><H>{a.title}</H><P sub>{t("الدرجة", "Points")}: {a.maxPoints} | {t("الموعد", "Due")}: {a.dueAt ? fmtDate(a.dueAt) : "-"}</P>{a.instructions ? <P>{a.instructions}</P> : null}</Card>}
      {d?.submissions.map((s) => <Card key={s.id}><P>{t(`المحاولة ${s.attempt}`, `Attempt ${s.attempt}`)}: {fmtDate(s.submittedAt)}{s.late ? ` (${t("متأخر", "late")})` : ""}</P>{s.text ? <P sub>{s.text}</P> : null}{s.score !== undefined && <P>{t("الدرجة", "Grade")}: {s.score}</P>}{s.feedback ? <P>{s.feedback}</P> : null}</Card>)}
      {a && (!done || a.allowResubmit) && (
        <Card>
          <H>{done ? t("إعادة التسليم", "Resubmit") : t("تسليم جديد", "New submission")}</H>
          {textOk && <Field label={t("إجابتك", "Your answer")} value={text} onChangeText={setText} multiline numberOfLines={5} style={{ minHeight: 110 }} />}
          {fileOk && <>
            {photos.map((p, i) => <P key={i} sub>{p.name}</P>)}
            <Btn title={t("إضافة صورة من المعرض", "Add a photo from gallery")} onPress={async () => { const p = await pickPhoto(false); if (p) setPhotos([...photos, p].slice(0, 10)); }} />
            <Btn title={t("تصوير", "Take a photo")} onPress={async () => { const p = await pickPhoto(true); if (p) setPhotos([...photos, p].slice(0, 10)); }} />
          </>}
          {pct !== null && <P sub>{t(`جارٍ الرفع ${pct}%`, `Uploading ${pct}%`)}</P>}
          <Btn primary title={t("تسليم", "Submit")} disabled={!canSubmit || pct !== null} onPress={submit} />
        </Card>)}
    </Screen>
  );
}
