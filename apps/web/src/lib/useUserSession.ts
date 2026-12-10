"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "./api";
import { usePrefs } from "./prefs";
import { setSession } from "./session";
import { useSession } from "./useSession";

export type Me = { id: string; orgId: string; schoolId: string | null; permissions: string[]; kind: string; mustChangePassword: boolean };

// بعد إعادة تحميل الصفحة بنستعيد الجلسة من كوكي الـrefresh، ولو مفيش بنحوّل للدخول
export function useUserSession(opts: { allowMustChange?: boolean } = {}) {
  const router = useRouter();
  const { locale } = usePrefs();
  const session = useSession();
  const [restoring, setRestoring] = useState(true);
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    if (session) { setRestoring(false); return; }
    api("/auth/refresh", { method: "POST", body: {}, locale })
      .then((r) => setSession({ kind: "user", token: r.accessToken }))
      .catch(() => router.replace("/login"))
      .finally(() => setRestoring(false));
  }, [session, router, locale]);

  useEffect(() => {
    if (session?.kind !== "user") return;
    api<Me>("/auth/me", { locale }).then(setMe).catch(() => setMe(null));
  }, [session, locale]);

  // كلمة المرور المؤقتة: مفيش صفحة تانية تفتح قبل ما تتغيّر
  const mustChange = !!me?.mustChangePassword && !opts.allowMustChange;
  useEffect(() => { if (mustChange) router.replace("/change-password"); }, [mustChange, router]);

  return { ready: !restoring && session?.kind === "user" && !!me && !mustChange, me, locale };
}

export const can = (me: Me | null, p: string) => !!me?.permissions.includes(p);
