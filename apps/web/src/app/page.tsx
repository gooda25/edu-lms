"use client";
import Link from "next/link";
import { TopBar } from "@/components";
import { usePrefs } from "@/lib/prefs";

export default function Home() {
  const { t } = usePrefs();
  return (
    <>
      <TopBar title={t("منصة التعلم", "Learning platform")} />
      <main className="container">
        <div className="card row">
          <Link href="/login"><button className="primary">{t("دخول المؤسسة", "Institution sign in")}</button></Link>
          <Link href="/owner"><button>{t("لوحة المالك", "Owner panel")}</button></Link>
        </div>
      </main>
    </>
  );
}
