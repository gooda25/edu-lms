import { prisma } from "../core/db";
import { cfg } from "../core/settingsRegistry";

export const BADGES = {
  first_steps: { ar: "الخطوة الأولى", en: "First steps", descAr: "أول نشاط لك على المنصة", descEn: "Your first activity on the platform" },
  lessons_10: { ar: "قارئ نشيط", en: "Active learner", descAr: "أكملت 10 دروس", descEn: "Completed 10 lessons" },
  on_time_5: { ar: "ملتزم بالمواعيد", en: "On time", descAr: "سلّمت 5 تكليفات في موعدها", descEn: "Submitted 5 assignments on time" },
  perfect_quiz: { ar: "درجة كاملة", en: "Perfect score", descAr: "حصلت على الدرجة الكاملة في اختبار", descEn: "Full marks on a quiz" },
} as const;
export type BadgeCode = keyof typeof BADGES;

type Kind = "lesson" | "submission" | "quiz";

/**
 * بيمنح نقاط حدث واحد (مرة واحدة بس لكل مرجع) ويفحص الشارات. مقفول لو المؤسسة ما فعّلتش النقاط.
 * أي فشل هنا مايوقعش العملية الأصلية (التسليم أو الاختبار أهم من النقاط)، لكن بيتسجّل في اللوج.
 */
export async function awardPoints(p: { orgId: string; studentId: string; sectionId?: string; kind: Kind; refId: string; late?: boolean; perfect?: boolean }) {
  try {
    const org = await prisma.organization.findUnique({ where: { id: p.orgId }, select: { gamification: true } });
    if (!org?.gamification) return;
    const points = p.kind === "lesson" ? await cfg("gamification.pointsLesson") : p.kind === "quiz" ? await cfg("gamification.pointsQuiz") : p.late ? await cfg("gamification.pointsLateSubmission") : await cfg("gamification.pointsSubmission");
    await prisma.pointEvent.upsert({ where: { studentId_kind_refId: { studentId: p.studentId, kind: p.kind, refId: p.refId } }, update: {}, create: { orgId: p.orgId, studentId: p.studentId, sectionId: p.sectionId, kind: p.kind, refId: p.refId, points } });
    const grant = (code: BadgeCode) => prisma.badgeAward.upsert({ where: { studentId_code: { studentId: p.studentId, code } }, update: {}, create: { orgId: p.orgId, studentId: p.studentId, code } });
    await grant("first_steps");
    if (p.kind === "lesson" && (await prisma.pointEvent.count({ where: { studentId: p.studentId, kind: "lesson" } })) >= (await cfg("gamification.lessonsBadgeCount"))) await grant("lessons_10");
    if (p.kind === "submission" && !p.late && (await prisma.pointEvent.count({ where: { studentId: p.studentId, kind: "submission", points: { gt: 0 } } })) >= 1) {
      // التأخير مش محفوظ في الحدث، فنعدّ التسليمات في الموعد من الجدول الأصلي
      const onTime = await prisma.submission.count({ where: { studentId: p.studentId, late: false } });
      if (onTime >= (await cfg("gamification.onTimeBadgeCount"))) await grant("on_time_5");
    }
    if (p.kind === "quiz" && p.perfect) await grant("perfect_quiz");
  } catch (e) {
    console.error("rewards: award failed", (e as Error).message);
  }
}

export async function rewardsOf(orgId: string, studentId: string) {
  const [org, agg, recent, badges] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { gamification: true } }),
    prisma.pointEvent.aggregate({ where: { orgId, studentId }, _sum: { points: true }, _count: true }),
    prisma.pointEvent.findMany({ where: { orgId, studentId }, orderBy: { createdAt: "desc" }, take: 10, select: { kind: true, points: true, createdAt: true } }),
    prisma.badgeAward.findMany({ where: { orgId, studentId }, orderBy: { awardedAt: "asc" } }),
  ]);
  return {
    enabled: !!org?.gamification, total: agg._sum.points ?? 0, activities: agg._count, recent,
    badges: badges.map((b) => ({ code: b.code, awardedAt: b.awardedAt, ...(BADGES[b.code as BadgeCode] ?? { ar: b.code, en: b.code, descAr: "", descEn: "" }) })),
  };
}
