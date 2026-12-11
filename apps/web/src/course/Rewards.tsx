"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";

type R = { enabled: boolean; total: number; activities: number; badges: { code: string; ar: string; en: string; descAr: string; descEn: string }[] };

// بطاقة النقاط والشارات. بتختفي لو المدرسة مافعّلتش الميزة، ومفيش ترتيب بين الطلاب.
export default function Rewards({ path, locale }: { path: string; locale: string }) {
  const { t } = usePrefs();
  const [r, setR] = useState<R | null>(null);
  useEffect(() => { setR(null); api(path, { locale }).then(setR).catch(() => setR(null)); }, [path, locale]);
  if (!r?.enabled) return null;
  return (
    <section className="card" aria-labelledby="rw-h">
      <h3 id="rw-h">{t("النقاط والشارات", "Points and badges")}</h3>
      <p><b>{r.total}</b> {t("نقطة", "points")} · {t(`${r.activities} نشاط`, `${r.activities} activities`)}</p>
      {r.badges.length === 0 ? <p>{t("لا توجد شارات بعد", "No badges yet")}</p> : (
        <ul>{r.badges.map((b) => <li key={b.code}><b>{t(b.ar, b.en)}</b>: {t(b.descAr, b.descEn)}</li>)}</ul>)}
    </section>
  );
}
