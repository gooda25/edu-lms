import { useCallback, useEffect, useState } from "react";
import { isOffline } from "../../src/lib/api";
import { t } from "../../src/lib/i18n";
import { useSession } from "../../src/session";
import { Btn, Card, Field, H, Msg, P, Screen } from "../../src/ui";
import { FileImage } from "../../src/ui/FileImage";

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
  const [stale, setStale] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const load = useCallback(async () => {
    setErr(null);
    try { const r = await cache.load<any>(`lostfound:${q}`, () => client.request(`/lost-found?q=${encodeURIComponent(q)}`), isOffline); setItems(r.data.items); setStale(r.stale); if (r.data.sections) setLists({ sections: r.data.sections, grades: r.data.grades }); } catch (x) { setErr((x as Error).message); }
  }, [client, cache, q]);
  useEffect(() => { void load(); }, [load]);
  const send = async () => {
    setErr(null); setOk(null);
    try { await client.request(`/lost-found/${claim}/claim`, { body: f }); setClaim(null); setF(EMPTY); setOk(t("تم إرسال طلبك إلى مسؤول المفقودات", "Your request was sent")); } catch (x) { setErr((x as Error).message); }
  };
  return (
    <Screen>
      <Msg err={err} ok={ok} note={stale ? t("نسخة محفوظة. لا يوجد اتصال.", "Saved copy. You are offline.") : null} />
      <Field label={t("بحث", "Search")} value={q} onChangeText={setQ} />
      {items.length === 0 && <Card><P>{t("لا توجد أغراض", "No items")}</P></Card>}
      {items.map((it) => (
        <Card key={it.id} label={it.title}>
          <H>{it.title}</H>
          {it.foundPlace && <P sub>{it.foundPlace}</P>}
          {it.description ? <P>{it.description}</P> : null}
          {it.photoFileIds.map((id) => <FileImage key={id} id={id} alt={it.title} />)}
          {claim !== it.id ? <Btn primary title={t("هذا غرضي", "This is mine")} onPress={() => { setClaim(it.id); setOk(null); }} /> : (<>
            <P sub>{t("بيانات تثبت أنه غرضك", "Details that show it is yours")}</P>
            <Field label={t("اسم الطالب رباعيًا", "Student full name (four parts)")} value={f.studentName} onChangeText={(v) => setF({ ...f, studentName: v })} />
            <Field label={t("القسم أو الكلية", "Section or college")} value={f.section} onChangeText={(v) => setF({ ...f, section: v })} placeholder={lists.sections[0]} />
            <Field label={t("الصف الدراسي", "Grade")} value={f.grade} onChangeText={(v) => setF({ ...f, grade: v })} placeholder={lists.grades[0]} />
            <Field label={t("رقم الفصل", "Class number")} value={f.classroom} onChangeText={(v) => setF({ ...f, classroom: v })} />
            <Field label={t("متى فُقد", "When it was lost")} value={f.lostAt} onChangeText={(v) => setF({ ...f, lostAt: v })} />
            <Field label={t("رسالة", "Message")} value={f.message} onChangeText={(v) => setF({ ...f, message: v })} multiline />
            <Btn primary title={t("إرسال الطلب", "Send request")} onPress={send} />
            <Btn title={t("إلغاء", "Cancel")} onPress={() => setClaim(null)} />
          </>)}
        </Card>))}
    </Screen>
  );
}
