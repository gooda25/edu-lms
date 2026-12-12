import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { createClient, isOffline, type Client } from "./lib/api";
import { createCache, type Cache } from "./lib/cache";
import { getLocale, onLocale, setLocale, type Locale } from "./lib/i18n";
import { API_URL, kv, secureTokens } from "./platform";
import { registerPush } from "./push";
import { TOKENS, type Palette } from "./ui/tokens";

export type Me = { id: string; orgId: string; schoolId: string | null; permissions: string[]; kind: string; locale: string; mustChangePassword: boolean };
type Ctx = { client: Client; cache: Cache; me: Me | null; ready: boolean; palette: Palette; locale: Locale; refreshMe: () => Promise<void>; signedOut: () => void; changeLocale: (l: Locale) => Promise<void> };
const C = createContext<Ctx | null>(null);
export const useSession = () => { const c = useContext(C); if (!c) throw new Error("no session"); return c; };
const CACHE_KEYS = ["me", "summary", "courses", "magazine", "lostfound"];

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const [locale, setLoc] = useState<Locale>(getLocale());
  const scheme = useColorScheme();
  useEffect(() => onLocale(() => setLoc(getLocale())), []);
  const cache = useMemo(() => createCache(kv), []);
  const client = useMemo(() => createClient({ baseUrl: API_URL, tokens: secureTokens, getLocale, onAuthLost: () => { setMe(null); void cache.clearAll(CACHE_KEYS); } }), [cache]);

  const refreshMe = useCallback(async () => {
    if (!(await client.hasSession())) { setMe(null); return; }
    try { setMe((await cache.load<Me>("me", () => client.request("/auth/me"), isOffline)).data); } catch { setMe(null); }
  }, [client, cache]);
  useEffect(() => { void (async () => {
    const saved = await kv.get("locale"); if (saved === "ar" || saved === "en") setLocale(saved);
    await refreshMe(); setReady(true);
  })(); }, [refreshMe]);

  useEffect(() => { if (me && !me.mustChangePassword) void registerPush(client); }, [me, client]);

  const value: Ctx = {
    client, cache, me, ready, locale, refreshMe,
    palette: scheme === "dark" ? TOKENS.dark : TOKENS.light,
    signedOut: () => { setMe(null); void cache.clearAll(CACHE_KEYS); },
    changeLocale: async (l) => { setLocale(l); await kv.set("locale", l); },
  };
  return <C.Provider value={value}>{children}</C.Provider>;
}
