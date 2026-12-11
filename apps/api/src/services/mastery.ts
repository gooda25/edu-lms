import { Prisma, type Section } from "@prisma/client";
import { prisma } from "../core/db";
import { HttpError } from "../core/middleware";
import { cfg } from "../core/settingsRegistry";

/** الهدف لازم يكون تابع لنفس مقرر الشعبة (وإلا نفس الهدف يتربط بمقرر غريب). */
export async function assertObjective(section: Pick<Section, "orgId" | "courseId">, objectiveId?: string | null) {
  if (!objectiveId) return;
  const o = await prisma.learningObjective.findFirst({ where: { id: objectiveId, orgId: section.orgId, courseId: section.courseId } });
  if (!o) throw new HttpError(404, "objective_not_found", "هدف التعلّم غير موجود في هذا المقرر", "Learning objective not found in this course");
}

export type MasteryLevel = "none" | "beginning" | "developing" | "proficient";
export const levelOf = (pct: number | null, proficient: number, developing: number): MasteryLevel =>
  pct === null ? "none" : pct >= proficient ? "proficient" : pct >= developing ? "developing" : "beginning";

type Cell = { earned: Prisma.Decimal; possible: Prisma.Decimal; evidence: number };
const zero = () => new Prisma.Decimal(0);

/**
 * إتقان الطلاب لأهداف مقرر الشعبة. الدليل: أسئلة الاختبارات (آخر محاولة مسلّمة لكل اختبار، وللأسئلة المسحوبة فقط)
 * وتكليفات اتصحّحت واتسلّمت للطالب (الدرجة قبل خصم التأخير، لأن الإتقان مهارة مش التزام بالموعد).
 */
export async function sectionMastery(section: Pick<Section, "id" | "orgId" | "courseId">, studentIds: string[]) {
  const objectives = await prisma.learningObjective.findMany({ where: { orgId: section.orgId, courseId: section.courseId }, orderBy: [{ position: "asc" }, { code: "asc" }] });
  const proficient = await cfg("mastery.proficientPercent");
  const developing = await cfg("mastery.developingPercent");
  const cells = new Map<string, Cell>(); // `${student}|${objective}`
  const add = (st: string, ob: string, earned: Prisma.Decimal, possible: Prisma.Decimal) => {
    const k = `${st}|${ob}`; const c = cells.get(k) ?? { earned: zero(), possible: zero(), evidence: 0 };
    c.earned = c.earned.add(earned); c.possible = c.possible.add(possible); c.evidence += 1; cells.set(k, c);
  };
  if (objectives.length && studentIds.length) {
    const ids = objectives.map((o) => o.id);
    const quizzes = await prisma.quiz.findMany({ where: { sectionId: section.id, publishedAt: { not: null } }, include: { questions: { where: { objectiveId: { in: ids } } } } });
    const qz = quizzes.filter((q) => q.questions.length);
    if (qz.length) {
      const attempts = await prisma.quizAttempt.findMany({ where: { quizId: { in: qz.map((q) => q.id) }, studentId: { in: studentIds }, status: { in: ["submitted", "expired"] } }, orderBy: { attempt: "asc" } });
      const latest = new Map<string, (typeof attempts)[number]>();
      for (const a of attempts) latest.set(`${a.quizId}|${a.studentId}`, a);
      for (const a of latest.values()) {
        const quiz = qz.find((q) => q.id === a.quizId)!;
        const drawn = Array.isArray(a.drawnIds) ? new Set(a.drawnIds as string[]) : null;
        const answers = a.answers as Record<string, string>;
        for (const q of quiz.questions) {
          if (drawn && !drawn.has(q.id)) continue;
          add(a.studentId, q.objectiveId!, answers[q.id] === q.correct ? q.points : zero(), q.points);
        }
      }
    }
    const asg = await prisma.assignment.findMany({ where: { sectionId: section.id, objectiveId: { in: ids }, publishedAt: { not: null } }, select: { id: true, objectiveId: true, maxPoints: true } });
    if (asg.length) {
      const subs = await prisma.submission.findMany({ where: { assignmentId: { in: asg.map((a) => a.id) }, studentId: { in: studentIds }, returnedAt: { not: null }, score: { not: null } }, orderBy: { attempt: "asc" } });
      const lastSub = new Map<string, (typeof subs)[number]>();
      for (const s of subs) lastSub.set(`${s.assignmentId}|${s.studentId}`, s);
      for (const s of lastSub.values()) { const a = asg.find((x) => x.id === s.assignmentId)!; add(s.studentId, a.objectiveId!, s.rawScore ?? s.score!, a.maxPoints); }
    }
  }
  const cellOf = (st: string, ob: string) => {
    const c = cells.get(`${st}|${ob}`);
    const pct = c && c.possible.gt(0) ? Number(c.earned.div(c.possible).mul(100).toFixed(1)) : null;
    return { percent: pct, level: levelOf(pct, proficient, developing), evidence: c?.evidence ?? 0 };
  };
  return { objectives, thresholds: { proficient, developing }, cellOf };
}
