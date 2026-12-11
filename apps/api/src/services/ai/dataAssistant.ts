// مساعد الإدارة: بيجاوب أسئلة عن بيانات المؤسسة نفسها بنفس تصميم مكتباتي.
// النموذج بيختار نوع السؤال من قايمة ثابتة بس (ومعاه بارامترات بسيطة)، مابيشوفش بيانات ومابيكتبش رقم.
// الرقم بيطلع من استعلام Prisma محصور في نطاق المستخدم، والجملة النهائية بتتبني من قوالب هنا مش من النموذج،
// فمفيش رقم مهلوس يتسرّب لإجابة حقيقية. أي سؤال برّه القايمة بياخد «مش عارف» مع اللي أقدر أجاوب عليه.
import { prisma } from "../../core/db";
import { getAiProvider } from "./provider";

export const INTENTS = [
  "students_count", "teachers_count", "new_students_count", "sections_count", "overdue_assignments", "pending_grading",
  "top_late_students", "quiz_average", "guardians_without_consent", "held_students", "upcoming_live_sessions", "open_claims_count", "unknown",
] as const;
export type Intent = (typeof INTENTS)[number];
type Params = { unit?: string; period?: "month" | "year" | "all"; limit?: number; title?: string };

const INTENT_LIST = `
- students_count: كام طالب؟ params: { unit?: string (اسم الصف أو الفصل) }
- teachers_count: كام معلم؟ params: {}
- new_students_count: كام طالب جديد اتسجل؟ params: { period: "month"|"year"|"all" }
- sections_count: كام شعبة/فصل دراسي؟ params: {}
- overdue_assignments: كام تسليم ناقص في تكاليف عدّى ميعادها؟ params: {}
- pending_grading: كام تسليم لسه ما اتصحّحش؟ params: {}
- top_late_students: أكتر الطلاب تأخرًا في التسليم؟ params: { limit?: number }
- quiz_average: متوسط درجات اختبار؟ params: { title?: string }
- guardians_without_consent: كام طالب ولي أمره لسه ما وافقش على معالجة البيانات؟ params: {}
- held_students: كام طالب موقوف إداريًا؟ params: {}
- upcoming_live_sessions: كام حصة مباشرة قادمة خلال أسبوع؟ params: {}
- open_claims_count: كام طلب استلام مفقودات جديد؟ params: {}
أمثلة: "كام طالب عندنا" = students_count، "مين بيتأخر في الواجبات" = top_late_students، "who has not submitted" = overdue_assignments.
`.trim();

export const SUGGESTIONS = {
  ar: ["كام طالب عندنا؟", "كام تسليم لسه ما اتصحّحش؟", "أكتر الطلاب تأخرًا في التسليم؟", "كام طالب ولي أمره لسه ما وافقش؟", "كام حصة مباشرة قادمة؟"],
  en: ["How many students do we have?", "How many submissions are not graded yet?", "Which students submit late the most?", "How many students have no guardian consent?", "How many live sessions are coming up?"],
};

const parseJSON = (c: string): any => {
  try { return JSON.parse(c.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim()); }
  catch { const m = c.match(/\{[\s\S]*?\}/); if (m) try { return JSON.parse(m[0]); } catch { /* */ } return null; }
};

export async function classifyIntent(question: string): Promise<{ intent: Intent; params: Params }> {
  const system = `أنت مصنّف نوايا لمساعد إدارة منصة تعليمية. مهمتك الوحيدة: تحديد أي نوع من الأسئلة دي بيسأله المسؤول، واستخراج بارامترات بسيطة. ماتجاوبش السؤال ومتخترعش أرقام.\n\nأنواع الأسئلة المدعومة فقط:\n${INTENT_LIST}\n\nلو السؤال مش من الأنواع دي رجّع intent: "unknown".\nرجّع JSON فقط بالشكل: {"intent": "...", "params": {...}}`;
  let raw = "";
  try { raw = await getAiProvider().complete({ system, user: question, maxTokens: 200, json: true }); } catch { return { intent: "unknown", params: {} }; }
  const p = parseJSON(raw);
  if (!p || !(INTENTS as readonly string[]).includes(p.intent)) return { intent: "unknown", params: {} };
  const params: Params = {};
  const q = p.params ?? {};
  if (typeof q.unit === "string") params.unit = q.unit.slice(0, 60);
  if (typeof q.title === "string") params.title = q.title.slice(0, 80);
  if (["month", "year", "all"].includes(q.period)) params.period = q.period;
  if (Number.isFinite(q.limit)) params.limit = Math.min(Math.max(1, Math.floor(q.limit)), 20);
  return { intent: p.intent, params };
}

const since = (p?: string) => { const n = new Date(); return p === "month" ? new Date(n.getFullYear(), n.getMonth(), 1) : p === "year" ? new Date(n.getFullYear(), 0, 1) : undefined; };
const b = (ar: string, en: string, lang: "ar" | "en") => (lang === "ar" ? ar : en);

export async function executeIntent(intent: Intent, params: Params, orgId: string, schoolIds: string[], lang: "ar" | "en"): Promise<{ answer: string; data: unknown }> {
  const inScope = { orgId, schoolId: { in: schoolIds } };
  switch (intent) {
    case "students_count": {
      const unit = params.unit ? await prisma.unit.findFirst({ where: { orgId, schoolId: { in: schoolIds }, name: { contains: params.unit, mode: "insensitive" } }, select: { id: true, name: true } }) : null;
      const count = unit
        ? await prisma.studentProfile.count({ where: { orgId, schoolId: { in: schoolIds }, unitId: unit.id, user: { status: "active", erasedAt: null } } })
        : await prisma.user.count({ where: { orgId, kind: "student", status: "active", erasedAt: null, schoolId: { in: schoolIds } } });
      return { data: { count, unit: unit?.name ?? null }, answer: b(`عدد الطلاب${unit ? ` في ${unit.name}` : ""}: ${count}.`, `Students${unit ? ` in ${unit.name}` : ""}: ${count}.`, lang) };
    }
    case "teachers_count": {
      const count = await prisma.user.count({ where: { orgId, kind: "teacher", status: "active", erasedAt: null, OR: [{ schoolId: { in: schoolIds } }, { schoolId: null }] } });
      return { data: { count }, answer: b(`عدد المعلمين: ${count}.`, `Teachers: ${count}.`, lang) };
    }
    case "new_students_count": {
      const from = since(params.period);
      const count = await prisma.user.count({ where: { orgId, kind: "student", schoolId: { in: schoolIds }, ...(from ? { createdAt: { gte: from } } : {}) } });
      return { data: { count }, answer: b(`الطلاب الجدد${params.period === "month" ? " هذا الشهر" : params.period === "year" ? " هذه السنة" : ""}: ${count}.`, `New students: ${count}.`, lang) };
    }
    case "sections_count": {
      const count = await prisma.section.count({ where: inScope });
      return { data: { count }, answer: b(`عدد الشُعب: ${count}.`, `Sections: ${count}.`, lang) };
    }
    case "overdue_assignments": {
      const asg = await prisma.assignment.findMany({ where: { orgId, publishedAt: { not: null }, dueAt: { lt: new Date() }, section: { schoolId: { in: schoolIds } } }, select: { id: true, sectionId: true, _count: { select: { submissions: true } } } });
      let missing = 0;
      for (const a of asg) {
        const enrolled = await prisma.enrollment.count({ where: { sectionId: a.sectionId, status: "active" } });
        const done = await prisma.submission.groupBy({ by: ["studentId"], where: { assignmentId: a.id } });
        missing += Math.max(0, enrolled - done.length);
      }
      return { data: { assignments: asg.length, missing }, answer: asg.length === 0 ? b("لا توجد تكاليف انتهى موعدها.", "No assignments past their deadline.", lang) : b(`فيه ${missing} تسليم ناقص في ${asg.length} تكليف انتهى موعده.`, `${missing} missing submission(s) across ${asg.length} past-due assignment(s).`, lang) };
    }
    case "pending_grading": {
      const count = await prisma.submission.count({ where: { orgId, gradedAt: null, assignment: { section: { schoolId: { in: schoolIds } } } } });
      return { data: { count }, answer: count === 0 ? b("كل التسليمات اتصحّحت 👍", "Everything is graded 👍", lang) : b(`فيه ${count} تسليم لسه ما اتصحّحش.`, `${count} submission(s) not graded yet.`, lang) };
    }
    case "top_late_students": {
      const limit = Math.min(params.limit ?? 5, 20);
      const g = await prisma.submission.groupBy({ by: ["studentId"], where: { orgId, late: true, assignment: { section: { schoolId: { in: schoolIds } } } }, _count: { studentId: true }, orderBy: { _count: { studentId: "desc" } }, take: limit });
      const names = new Map((await prisma.user.findMany({ where: { id: { in: g.map((x) => x.studentId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      const list = g.map((x, i) => `${i + 1}. ${names.get(x.studentId) ?? ""} (${x._count.studentId})`).join("\n");
      return { data: g, answer: g.length === 0 ? b("لا توجد تسليمات متأخرة 👍", "No late submissions 👍", lang) : b(`أكتر الطلاب تأخرًا:\n${list}`, `Most late submissions:\n${list}`, lang) };
    }
    case "quiz_average": {
      const quiz = await prisma.quiz.findFirst({ where: { orgId, publishedAt: { not: null }, section: { schoolId: { in: schoolIds } }, ...(params.title ? { title: { contains: params.title, mode: "insensitive" } } : {}) }, orderBy: { createdAt: "desc" }, select: { id: true, title: true } });
      if (!quiz) return { data: null, answer: b("ما لقيتش اختبار بالاسم ده.", "No matching quiz found.", lang) };
      const att = await prisma.quizAttempt.findMany({ where: { quizId: quiz.id, status: { in: ["submitted", "expired"] }, maxScore: { gt: 0 } }, select: { studentId: true, score: true, maxScore: true } });
      const best = new Map<string, number>();
      for (const a of att) best.set(a.studentId, Math.max(best.get(a.studentId) ?? 0, Number(a.score ?? 0) / Number(a.maxScore) * 100));
      const avg = best.size ? [...best.values()].reduce((x, y) => x + y, 0) / best.size : null;
      return { data: { quiz: quiz.title, students: best.size, average: avg }, answer: avg === null ? b(`لا توجد نتائج لاختبار «${quiz.title}» بعد.`, `No results for "${quiz.title}" yet.`, lang) : b(`متوسط «${quiz.title}»: ${avg.toFixed(1)}% (${best.size} طالب، أفضل محاولة لكل طالب).`, `Average for "${quiz.title}": ${avg.toFixed(1)}% (${best.size} students, best attempt each).`, lang) };
    }
    case "guardians_without_consent": {
      const kids = await prisma.user.findMany({ where: { orgId, kind: "student", status: "active", erasedAt: null, schoolId: { in: schoolIds }, guardians: { some: {} } }, select: { id: true } });
      const ok = new Set((await prisma.consent.findMany({ where: { orgId, kind: "data_processing", withdrawnAt: null, studentId: { in: kids.map((k) => k.id) } }, select: { studentId: true } })).map((c) => c.studentId));
      const count = kids.filter((k) => !ok.has(k.id)).length;
      return { data: { count, total: kids.length }, answer: b(`${count} طالب من ${kids.length} ولي أمره لسه ما وافقش على معالجة البيانات.`, `${count} of ${kids.length} students have a guardian who has not given consent yet.`, lang) };
    }
    case "held_students": {
      const count = await prisma.accessHold.count({ where: { orgId, status: "active" } });
      return { data: { count }, answer: b(`الطلاب الموقوفون إداريًا: ${count}.`, `Students on administrative hold: ${count}.`, lang) };
    }
    case "upcoming_live_sessions": {
      const count = await prisma.liveSession.count({ where: { orgId, status: "scheduled", startsAt: { gte: new Date(), lte: new Date(Date.now() + 7 * 864e5) }, sectionId: { in: (await prisma.section.findMany({ where: inScope, select: { id: true } })).map((s) => s.id) } } });
      return { data: { count }, answer: b(`الحصص المباشرة خلال أسبوع: ${count}.`, `Live sessions in the next 7 days: ${count}.`, lang) };
    }
    case "open_claims_count": {
      const count = await prisma.lostFoundClaim.count({ where: { orgId, schoolId: { in: schoolIds }, status: "new" } });
      return { data: { count }, answer: b(`طلبات استلام المفقودات الجديدة: ${count}.`, `New lost and found claims: ${count}.`, lang) };
    }
    default:
      return { data: null, answer: b("لسه معرفش أجاوب على السؤال ده. أقدر أجاوب عن: عدد الطلاب والمعلمين والشُعب، التسليمات الناقصة والمتأخرة وغير المصحّحة، متوسط الاختبارات، موافقات أولياء الأمور، الإيقاف الإداري، الحصص المباشرة، ومفقودات المدرسة.", "I can't answer that yet. I can answer about: students, teachers and sections, missing, late and ungraded submissions, quiz averages, guardian consent, administrative holds, live sessions and lost and found.", lang) };
  }
}

export async function askAssistant(question: string, orgId: string, schoolIds: string[], lang: "ar" | "en") {
  const { intent, params } = await classifyIntent(question);
  const r = await executeIntent(intent, params, orgId, schoolIds, lang);
  return { intent, ...r };
}
