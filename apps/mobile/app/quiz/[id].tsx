import { Stack, useLocalSearchParams } from "expo-router";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import * as ScreenCapture from "expo-screen-capture";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { createBlurCounter, mmss, remainingSeconds } from "../../src/lib/quiz";
import { t } from "../../src/lib/i18n";
import { useSession } from "../../src/session";
import { Btn, Card, H, Msg, P, Screen } from "../../src/ui";

type Q = { id: string; number: number; kind: string; text: string; points: string; options: { id: string; text: string }[] };
type Attempt = { attemptId: string; deadlineAt: string | null; answers: Record<string, string>; questions: Q[]; lockdown?: boolean; violations?: number };

// أداء الاختبار: الإجابات بتتحفظ عند السيرفر مع كل اختيار، والوقت من موعد السيرفر. الاختبار الآمن بيمنع لقطات الشاشة
// وبيسجّل خروج التطبيق من الأمام كمخالفة (رادع وتسجيل مش منع تام، زي الويب).
export default function Quiz() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { client } = useSession();
  const [att, setAtt] = useState<Attempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [left, setLeft] = useState<number | null>(null);
  const [viol, setViol] = useState(0);
  const [result, setResult] = useState<{ score: string; maxScore: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const attRef = useRef<Attempt | null>(null); attRef.current = att;
  const answersRef = useRef(answers); answersRef.current = answers;

  const finish = useCallback(async () => {
    const a = attRef.current; if (!a) return;
    try { const r = await client.request(`/courses/attempts/${a.attemptId}/submit`, { body: { answers: answersRef.current } }); setResult(r.result); setAtt(null); setLeft(null); } catch (x) { setErr((x as Error).message); }
  }, [client]);

  const start = async () => {
    setErr(null);
    try { const r: Attempt = await client.request(`/courses/quizzes/${id}/start`, { method: "POST", body: {} }); setAtt(r); setAnswers(r.answers ?? {}); setViol(r.violations ?? 0); setLeft(remainingSeconds(r.deadlineAt)); } catch (x) { setErr((x as Error).message); }
  };

  // العدّاد: من موعد السيرفر، وعند الصفر بيتسلّم تلقائيًا
  useEffect(() => {
    if (!att?.deadlineAt) return;
    const timer = setInterval(() => { const s = remainingSeconds(att.deadlineAt); setLeft(s); if (s === 0) { clearInterval(timer); void finish(); } }, 1000);
    return () => clearInterval(timer);
  }, [att, finish]);

  // الوضع الآمن: منع لقطات الشاشة وتسجيل الخروج من التطبيق
  useEffect(() => {
    if (!att) return;
    void activateKeepAwakeAsync("quiz");
    if (!att.lockdown) return () => { void deactivateKeepAwake("quiz"); };
    void ScreenCapture.preventScreenCaptureAsync("quiz");
    const report = async () => {
      const a = attRef.current; if (!a) return;
      try {
        const r = await client.request(`/courses/attempts/${a.attemptId}/violations`, { body: { kind: "blur" } });
        setViol(r.count);
        if (r.submitted) { const done = await client.request(`/courses/attempts/${a.attemptId}`); setResult(done); setAtt(null); setLeft(null); }
      } catch { /* انقطاع الشبكة: هيتسجّل أول طلب ناجح، والمعلم بيشوف اللي وصل */ }
    };
    const on = createBlurCounter(() => void report());
    const sub = AppState.addEventListener("change", on);
    return () => { sub.remove(); void ScreenCapture.allowScreenCaptureAsync("quiz"); void deactivateKeepAwake("quiz"); };
  }, [att?.attemptId, att?.lockdown, client]);

  const pick = async (qid: string, oid: string) => {
    setAnswers({ ...answers, [qid]: oid });
    try { await client.request(`/courses/attempts/${att!.attemptId}/answers`, { method: "PUT", body: { answers: { [qid]: oid } } }); } catch (x) { setErr((x as Error).message); }
  };

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: t("الاختبار", "Quiz") }} />
      <Msg err={err} />
      {result && <Card><H>{t("تم التسليم", "Submitted")}</H><P>{t(`درجتك ${result.score} من ${result.maxScore}`, `Your score is ${result.score} of ${result.maxScore}`)}</P></Card>}
      {!att && !result && <Card><P>{t("عند البدء يبدأ العدّاد ولا يتوقف. الاتصال بالإنترنت مطلوب أثناء الاختبار.", "The timer starts when you begin and does not stop. An internet connection is required during the quiz.")}</P><Btn primary title={t("ابدأ", "Start")} onPress={start} /></Card>}
      {att && (<>
        <Card>
          {left !== null && <H>{t("الوقت المتبقي", "Time left")}: {mmss(left)}</H>}
          {att.lockdown && <P sub>{t("اختبار آمن: ابقَ في التطبيق. الخروج منه يُسجَّل.", "Secure quiz: stay in the app. Leaving it is logged.")}{viol > 0 ? ` ${t(`المخالفات: ${viol}`, `Violations: ${viol}`)}` : ""}</P>}
        </Card>
        {att.questions.map((q) => (
          <Card key={q.id} label={`${q.number}`}>
            <P>{q.number}. ({q.points}) {q.text}</P>
            {q.options.map((o) => <Btn key={o.id} primary={answers[q.id] === o.id} title={o.text} onPress={() => pick(q.id, o.id)} />)}
          </Card>))}
        <Btn primary title={t("تسليم الاختبار", "Submit quiz")} onPress={finish} />
      </>)}
    </Screen>
  );
}
