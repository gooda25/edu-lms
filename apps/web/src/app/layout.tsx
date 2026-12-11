import type { ReactNode } from "react";
import { PrefsProvider } from "@/lib/prefs";
// الخطوط من الحزم محليًا (مفيش طلب لجوجل: خصوصية الزائر وGDPR، وشغالة أوفلاين)
import "@fontsource/almarai/400.css";
import "@fontsource/almarai/700.css";
import "@fontsource/almarai/800.css";
import "@fontsource/tajawal/400.css";
import "@fontsource/tajawal/500.css";
import "@fontsource/tajawal/700.css";
import "./tokens.css";
import "./globals.css";

export const metadata = { title: "LMS", description: "منصة التعلم" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl" data-theme="light" suppressHydrationWarning>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </head>
      <body><PrefsProvider>{children}</PrefsProvider></body>
    </html>
  );
}
