"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";

// هوك صغير للتبويبات: تحميل بيانات + تشغيل فعل مع رسالة نجاح أو خطأ
export function useTab<T>(path: string, deps: unknown[] = []) {
  const { locale } = usePrefs();
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const load = useCallback(async () => { try { setData(await api<T>(path, { locale })); } catch (x: any) { setErr(x.message); } }, [path, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (fn: () => Promise<string | void>) => { setErr(null); setOk(null); try { const m = await fn(); if (m) setOk(m); await load(); } catch (x: any) { setErr(x.message); } };
  return { data, err, ok, run, load, locale, setErr, setOk };
}
export const fmtDay = (v?: string | null) => (v ? new Date(v).toISOString().slice(0, 10) : "-");
export const fmtBytes = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`);
