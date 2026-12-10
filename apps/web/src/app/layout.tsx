import fs from "node:fs";
import path from "node:path";
import type { ReactNode } from "react";
import { PrefsProvider } from "@/lib/prefs";
import "./tokens.css";
import "./globals.css";

export const metadata = { title: "LMS", description: "منصة التعلم" };

const fontsUrl = fs.readFileSync(path.join(process.cwd(), "src/app/fonts-url.txt"), "utf8").trim();

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl" data-theme="light" suppressHydrationWarning>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="stylesheet" href={fontsUrl} />
      </head>
      <body><PrefsProvider>{children}</PrefsProvider></body>
    </html>
  );
}
