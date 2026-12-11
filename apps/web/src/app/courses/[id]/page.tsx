"use client";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Msg, TopBar } from "@/components";
import Assignments from "@/course/Assignments";
import { Announcements, Messages, OfficeHours } from "@/course/Comms";
import FinalGrades from "@/course/FinalGrades";
import Content from "@/course/Content";
import Grades from "@/course/Grades";
import Mastery from "@/course/Mastery";
import Live from "@/course/Live";
import AiAsk from "@/course/AiAsk";
import Quizzes from "@/course/Quizzes";
import type { Ctx } from "@/course/shared";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import { useUserSession } from "@/lib/useUserSession";

const TABS = [["content", "المحتوى", "Content"], ["assignments", "التكليفات", "Assignments"], ["quizzes", "الاختبارات", "Quizzes"], ["grades", "الدرجات", "Grades"], ["mastery", "الإتقان", "Mastery"], ["live", "الحصص المباشرة", "Live"], ["announcements", "الإعلانات", "Announcements"], ["messages", "الرسائل", "Messages"]] as const;

export default function CoursePage() {
  const { t } = usePrefs();
  const { ready, me, locale } = useUserSession();
  const { id } = useParams<{ id: string }>();
  const [info, setInfo] = useState<any>(null);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("content");
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  useEffect(() => { if (ready) api(`/courses/${id}`, { locale }).then(setInfo).catch((x) => setErr(x.message)); }, [ready, id, locale]);
  if (!ready || !me) return null;
  const c: Ctx = { sectionId: id, role: info?.role, locale, setErr, setOk };
  return (
    <>
      <TopBar title={info ? `${info.course.name} - ${info.name}` : t("المقرر", "Course")} />
      <main className="container">
        <p><a href="/courses">{t("مقرراتي", "My courses")}</a></p>
        <Msg err={err} ok={ok} />
        {info && (<>
          <nav className="tabs" aria-label={t("أقسام المقرر", "Course sections")}>
            {TABS.map(([k, ar, en]) => <button key={k} aria-current={tab === k ? "page" : undefined} onClick={() => { setErr(null); setOk(null); setTab(k); }}>{t(ar, en)}</button>)}
          </nav>
          {tab === "content" && <><AiAsk c={c} /><Content c={c} /></>}
          {tab === "assignments" && <Assignments c={c} />}
          {tab === "quizzes" && <Quizzes c={c} />}
          {tab === "grades" && <><Grades c={c} /><FinalGrades c={c} /></>}
          {tab === "mastery" && <Mastery c={c} />}
          {tab === "live" && <Live c={c} />}
          {tab === "announcements" && <><Announcements c={c} /><OfficeHours c={c} /></>}
          {tab === "messages" && <Messages c={c} />}
        </>)}
      </main>
    </>
  );
}
