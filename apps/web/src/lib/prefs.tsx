"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { t as translate, type Locale } from "@lms/shared";

type Theme = "light" | "dark";
type Ctx = { locale: Locale; setLocale: (l: Locale) => void; theme: Theme; setTheme: (t: Theme) => void; t: (ar: string, en: string) => string };
const PrefsCtx = createContext<Ctx | null>(null);

// التخزين المحلي ممكن يفشل (وضع خاص)، فكل قراءة وكتابة جوه try
const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>("ar");
  const [theme, setThemeState] = useState<Theme>("light");

  useEffect(() => {
    const l = read("lms.locale");
    if (l === "ar" || l === "en") setLocaleState(l);
    const th = read("lms.theme");
    if (th === "light" || th === "dark") setThemeState(th);
  }, []);
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
    document.documentElement.dataset.theme = theme;
  }, [locale, theme]);

  const value: Ctx = {
    locale, theme,
    setLocale: (l) => { setLocaleState(l); write("lms.locale", l); },
    setTheme: (x) => { setThemeState(x); write("lms.theme", x); },
    t: (ar, en) => translate(ar, en, locale),
  };
  return <PrefsCtx.Provider value={value}>{children}</PrefsCtx.Provider>;
}

export function usePrefs() {
  const c = useContext(PrefsCtx);
  if (!c) throw new Error("PrefsProvider missing");
  return c;
}
