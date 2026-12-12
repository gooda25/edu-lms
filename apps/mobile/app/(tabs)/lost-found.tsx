import { useCallback, useEffect, useState } from "react";
import { isOffline } from "../../src/lib/api";
import { uploadChunked } from "../../src/lib/upload";
import { pickPhoto, type Picked } from "../../src/ui/pickPhoto";
import { t } from "../../src/lib/i18n";
import { useSession } from "../../src/session";
import { Btn, Card, Field, H, Msg, P, Screen } from "../../src/ui";
import { FileImage } from "../../src/ui/FileImage";

type Claim = { id: string; contactName: string; guardianName: string | null; contact: string | null; section: string | null; grade: string | null; classroom: string | null; lostAt: string | null; message: string; item: { title: string } };
type Item = { id: string; title: string; description: string; foundPlace: string | null; photoFileIds: string[] };
const EMPTY = { studentName: "", section: "", grade: "", classroom: "", lostAt: "", message: "" };

// المفقودات: تصفح وطلب استلام. إضافة الأغراض وتسليمها من الموقع حاليًا.
export default function LostFound() {
  const { client, cache } = useSession();
  const [items, setItems] = useState<Item[]>([]);
  const [lists, setLists] = useState<{ sections: string[]; grades: string[] }>({ sections: [], grades: [] });
  const [q, setQ] = useState("");
  const [claim, setClaim] = useState<string | null>(null);
  const [f, setF] = useState(EMPTY);
  const [manage, setManage] = useState(false);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [nf, setNf] = useState({ title: "", foundPlace: "", description: "" });
  const [photos, setPhotos] = useState<Picked[]>([]);
  const [stale, setStale] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const load = useCallback(async () => {
    setErr(null);
    try { const r = await cache.load<any>(`lostfound:${q}`, () => client.request(`/lost-found?q=${encodeURIComponent(q)}`), isOffline); setItems(r.data.items); setStale(r.stale); if (r.data.sections) setLists({ sections: r.data.sections, grades: r.data.grades }); } catch (x) { setErr((x as Error).message); }
  }, [client, cache, q]);
  useEffect(() => { void load(); }, [load]);
  const loadManage = useCallback(async () => {
    try {
      const p = await client.request<{ manage: boolean }>("/lost-found/permissions"); setManage(p.manage);
      if (p.manage) setClaims((await client.request<{ items: Claim[] }>("/lost-found/claims?status=new")).items);
    } catch { setManage(false); }
  }, [client]);
  useEffect(() => { void loadManage(); }, [loadManage]);
  const addItem = async () => {
    setErr(null); setOk(null);
    try {
      const ids: string[] = []; for (const ph of photos) ids.push(await uploadChunked(client, ph.data, { filename: ph.name, purpose: "lostfound" }));
      await client.request("/lost-found", { body: { title: nf.title, description: nf.description, foundPlace: nf.foundPlace || null, photoFileIds: ids } });
      setNf({ title: "", foundPlace: "", description: "" }); setPhotos([]); setOk(t("أُضيف الغرض", "Item added")); await load();
    } catch (x) { setErr(isOffline(x) ? t("الإضافة تحتاج اتصالًا بالإنترنت", "Adding needs an internet connection") : (x as Error).message); }
  };
  const deliver = async (c: Claim) => { try { await client.request(`/lost-found/claims/${c.id}/deliver`, { method: "PUT", body: {} }); setOk(t("تم التسليم", "Handed over")); await Promise.all([load(), loadManage()]); } catch (x) { setErr((x as Error).message); } };
  const reject = async (c: Claim) => { try { await client.request(`/lost-found/claims/${c.id}`, { method: "PUT", body: { status: "rejected" } }); await loadManage(); } catch (x) { setErr((x as Error).message); } };
  const send = async () => {
    setErr(null); setOk(null);
    try { await client.request(`/lost-found/${claim}/claim`, { body: f }); setClaim(null); setF(EMPTY); setOk(t("تم إرسال طلبك إلى مسؤول المفقودات", "Your request was sent")); } catch (x) { setErr((x as Error).message); }
  };
  return (
    <Screen>
      <Msg err={err} ok={ok} note={stale ? t("نسخة محفوظة. لا يوجد اتصال.", "Saved copy. You are offline.") : null} />
      {manage && (<>
        <Card>
          <H>{t("إضافة غرض", "Add an item")}</H>
          <Field label={t("اسم الغرض", "Item name")} value={nf.title} onChangeText={(v) => setNf({ ...nf, title: v })} />
          <Field label={t("مكان العثور", "Where it was found")} value={nf.foundPlace} onChangeText={(v) => setNf({ ...nf, foundPlace: v })} />
          <Field label={t("وصف", "Description")} value={nf.description} onChangeText={(v) => setNf({ ...nf, description: v })} multiline />
          {photos.map((ph, i) => <P key={i} sub>{ph.name}</P>)}
          <Btn title={t("إضافة صورة", "Add a photo")} disabled={photos.length >= 4} onPress={async () => { const ph = await pickPhoto(false); if (ph) setPhotos([...photos, ph]); }} />
          <Btn title={t("تصوير", "Take a photo")} disabled={photos.length >= 4} onPress={async () => { const ph = await pickPhoto(true); if (ph) setPhotos([...photos, ph]); }} />
          <Btn primary title={t("إضافة", "Add")} disabled={nf.title.trim().length < 2} onPress={addItem} />
        </Card>
        {claims.length > 0 && <H>{t(`طلبات الاستلام (${claims.length})`, `Claims (${claims.length})`)}</H>}
        {claims.map((c) => (
          <Card key={c.id} label={c.item.title}>
            <P>{c.item.title}: {c.contactName}{c.guardianName ? ` (${t("ولي الأمر", "Guardian")}: ${c.guardianName})` : ""}</P>
            <P sub>{[c.contact, c.section, c.grade, c.classroom, c.lostAt].filter(Boolean).join(" | ")}</P>
            {c.message ? <P>{c.message}</P> : null}
            <Btn primary title={t("تسليم", "Hand over")} onPress={() => deliver(c)} />
            <Btn title={t("رفض", "Reject")} onPress={() => reject(c)} />
          </Card>))}
      </>)}
      <Field label={t("بحث", "Search")} value={q} onChangeText={setQ} />
      {items.length === 0 && <Card><P>{t("لا توجد أغراض", "No items")}</P></Card>}
      {items.map((it) => (
        <Card key={it.id} label={it.title}>
          <H>{it.title}</H>
          {it.foundPlace && <P sub>{it.foundPlace}</P>}
          {it.description ? <P>{it.description}</P> : null}
          {it.photoFileIds.map((id) => <FileImage key={id} id={id} alt={it.title} />)}
          {!manage && (claim !== it.id ? <Btn primary title={t("هذا غرضي", "This is mine")} onPress={() => { setClaim(it.id); setOk(null); }} /> : (<>
            <P sub>{t("بيانات تثبت أنه غرضك", "Details that show it is yours")}</P>
            <Field label={t("اسم الطالب رباعيًا", "Student full name (four parts)")} value={f.studentName} onChangeText={(v) => setF({ ...f, studentName: v })} />
            <Field label={t("القسم أو الكلية", "Section or college")} value={f.section} onChangeText={(v) => setF({ ...f, section: v })} placeholder={lists.sections[0]} />
            <Field label={t("الصف الدراسي", "Grade")} value={f.grade} onChangeText={(v) => setF({ ...f, grade: v })} placeholder={lists.grades[0]} />
            <Field label={t("رقم الفصل", "Class number")} value={f.classroom} onChangeText={(v) => setF({ ...f, classroom: v })} />
            <Field label={t("متى فُقد", "When it was lost")} value={f.lostAt} onChangeText={(v) => setF({ ...f, lostAt: v })} />
            <Field label={t("رسالة", "Message")} value={f.message} onChangeText={(v) => setF({ ...f, message: v })} multiline />
            <Btn primary title={t("إرسال الطلب", "Send request")} onPress={send} />
            <Btn title={t("إلغاء", "Cancel")} onPress={() => setClaim(null)} />
          </>))}
        </Card>))}
    </Screen>
  );
}
