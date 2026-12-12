import { prisma } from "../core/db";

// ملخص الطالب اليومي: متأخر، قادم، درجات حديثة. بيستخدمه الطالب لنفسه وولي الأمر لابنه (بعد الموافقة).
// الدرجات من التسليمات اللي اتسلّمت للطالب بس (returnedAt)، والاختبارات المسلَّمة.
export async function studentSummary(orgId: string, studentId: string, now = new Date()) {
  const enr = await prisma.enrollment.findMany({ where: { studentId, orgId, status: "active" }, select: { sectionId: true, section: { select: { parentId: true } } } });
  const ids = [...new Set(enr.flatMap((e) => [e.sectionId, ...(e.section.parentId ? [e.section.parentId] : [])]))];
  const info = new Map((await prisma.section.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, course: { select: { name: true } } } })).map((s) => [s.id, { section: s.name, course: s.course.name }]));
  const day = 864e5;
  const soon = new Date(+now + 7 * day), since = new Date(+now - 14 * day), oldest = new Date(+now - 60 * day);

  const [overdueRaw, dueSoon, quizzesSoon, graded, attempts] = await Promise.all([
    prisma.assignment.findMany({ where: { orgId, sectionId: { in: ids }, publishedAt: { not: null }, dueAt: { lt: now, gte: oldest }, submissions: { none: { studentId } } }, select: { id: true, sectionId: true, title: true, dueAt: true }, orderBy: { dueAt: "desc" }, take: 50 }),
    prisma.assignment.findMany({ where: { orgId, sectionId: { in: ids }, publishedAt: { not: null }, dueAt: { gte: now, lte: soon }, submissions: { none: { studentId } } }, select: { id: true, sectionId: true, title: true, dueAt: true }, orderBy: { dueAt: "asc" }, take: 50 }),
    prisma.quiz.findMany({ where: { orgId, sectionId: { in: ids }, publishedAt: { not: null }, closesAt: { gte: now, lte: soon }, attempts: { none: { studentId, status: { not: "in_progress" } } } }, select: { id: true, sectionId: true, title: true, closesAt: true }, orderBy: { closesAt: "asc" }, take: 50 }),
    prisma.submission.findMany({ where: { orgId, studentId, returnedAt: { gte: since }, score: { not: null } }, select: { id: true, score: true, returnedAt: true, assignment: { select: { title: true, maxPoints: true, sectionId: true } } }, orderBy: { returnedAt: "desc" }, take: 50 }),
    prisma.quizAttempt.findMany({ where: { orgId, studentId, status: { not: "in_progress" }, submittedAt: { gte: since }, score: { not: null } }, select: { id: true, score: true, maxScore: true, submittedAt: true, quiz: { select: { title: true, sectionId: true } } }, orderBy: { submittedAt: "desc" }, take: 50 }),
  ]);
  const at = (sid: string) => info.get(sid) ?? { section: "", course: "" };
  const pct = (s: any, m: any) => (Number(m) > 0 ? Math.round((Number(s) / Number(m)) * 1000) / 10 : null);
  const recentGrades = [
    ...graded.map((g) => ({ kind: "assignment", id: g.id, title: g.assignment.title, ...at(g.assignment.sectionId), score: g.score!.toFixed(2), maxPoints: g.assignment.maxPoints.toFixed(2), percent: pct(g.score, g.assignment.maxPoints), at: g.returnedAt! })),
    ...attempts.map((a) => ({ kind: "quiz", id: a.id, title: a.quiz.title, ...at(a.quiz.sectionId), score: a.score!.toFixed(2), maxPoints: a.maxScore?.toFixed(2) ?? null, percent: pct(a.score, a.maxScore), at: a.submittedAt! })),
  ].sort((x, y) => +y.at - +x.at).slice(0, 20);
  return {
    overdue: overdueRaw.map((a) => ({ id: a.id, title: a.title, ...at(a.sectionId), sectionId: a.sectionId, dueAt: a.dueAt })),
    upcoming: [
      ...dueSoon.map((a) => ({ type: "assignment_due", id: a.id, title: a.title, ...at(a.sectionId), sectionId: a.sectionId, at: a.dueAt! })),
      ...quizzesSoon.map((q) => ({ type: "quiz_closes", id: q.id, title: q.title, ...at(q.sectionId), sectionId: q.sectionId, at: q.closesAt! })),
    ].sort((x, y) => +x.at - +y.at),
    recentGrades,
    attendance: await attendanceOf(orgId, studentId, now),
  };
}

// حضور آخر 30 يوم من سجل SMS (مصدر الحقيقة). مفيش سجلات = null فالواجهة تخفي البطاقة.
async function attendanceOf(orgId: string, studentId: string, now: Date) {
  const from = new Date(+now - 30 * 864e5);
  const rows = await prisma.attendanceRecord.findMany({ where: { orgId, studentId, date: { gte: from } }, orderBy: { date: "desc" }, select: { date: true, status: true } });
  if (!rows.length) return null;
  const count = (st: string) => rows.filter((r) => r.status === st).length;
  return { days: 30, present: count("present"), absent: count("absent"), late: count("late"), excused: count("excused"), recent: rows.filter((r) => r.status !== "present").slice(0, 5).map((r) => ({ date: r.date.toISOString().slice(0, 10), status: r.status })) };
}
