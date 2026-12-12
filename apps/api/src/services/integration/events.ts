import type { Prisma } from "@prisma/client";
import { prisma } from "../../core/db";
import { emitEvent } from "./outbox";

// درجات LMS إلى SMS (grade.posted). بنبعت للطلاب المربوطين بـSMS بس (source=sms وليهم externalId)،
// والمعرّف اللي بيتبعت هو معرّف SMS. مفيش ربط فعّال = مفيش حاجة بتتعمل.
async function hasLink(orgId: string) {
  return !!(await prisma.productLink.findFirst({ where: { organizationId: orgId, product: "sms", status: "active", mode: "live", signingKeyEnc: { not: null } }, select: { id: true } }));
}
async function smsIds(orgId: string, userIds: string[]) {
  const us = await prisma.user.findMany({ where: { orgId, id: { in: userIds }, source: "sms", externalId: { not: null } }, select: { id: true, externalId: true } });
  return new Map(us.map((u) => [u.id, u.externalId!]));
}
const dec = (n: Prisma.Decimal | number | string) => Number(n).toFixed(2);

export async function emitFinalGrades(orgId: string, section: { id: string; schoolId: string; courseId: string }, grades: { id: string; studentId: string; percent: Prisma.Decimal; letter: string }[], at = new Date()) {
  if (!grades.length || !(await hasLink(orgId))) return 0;
  const [course, ids] = await Promise.all([prisma.course.findUniqueOrThrow({ where: { id: section.courseId }, select: { code: true, name: true } }), smsIds(orgId, grades.map((g) => g.studentId))]);
  let n = 0;
  for (const g of grades) {
    const ext = ids.get(g.studentId);
    if (!ext) continue;
    n += await emitEvent(orgId, "grade.posted", { studentId: ext, courseName: course.name, courseCode: course.code.toUpperCase(), title: course.name, kind: "final", score: dec(g.percent), maxScore: "100.00", letter: g.letter, externalRef: g.id, postedAt: at.toISOString() }, { schoolId: section.schoolId, now: at });
  }
  return n;
}

export async function emitAssignmentGrades(orgId: string, section: { id: string; schoolId: string; courseId: string }, a: { title: string; maxPoints: Prisma.Decimal }, subs: { id: string; studentId: string; score: Prisma.Decimal | null }[], at = new Date()) {
  const graded = subs.filter((s) => s.score !== null);
  if (!graded.length || !(await hasLink(orgId))) return 0;
  const [course, ids] = await Promise.all([prisma.course.findUniqueOrThrow({ where: { id: section.courseId }, select: { code: true, name: true } }), smsIds(orgId, graded.map((s) => s.studentId))]);
  let n = 0;
  for (const s of graded) {
    const ext = ids.get(s.studentId);
    if (!ext) continue;
    n += await emitEvent(orgId, "grade.posted", { studentId: ext, courseName: course.name, courseCode: course.code.toUpperCase(), title: a.title, kind: "assignment", score: dec(s.score!), maxScore: dec(a.maxPoints), externalRef: s.id, postedAt: at.toISOString() }, { schoolId: section.schoolId, now: at });
  }
  return n;
}

// حضور حصة مباشرة (LMS إلى SMS): `live_session.attendance`. SMS هو مصدر الحقيقة للحضور الرسمي، فالحدث ده
// اقتراح/إشارة بتوصله، وهو اللي يقرر يسجّله. الأنواع غير المعروفة بترجع 202 ignored من عنده فمفيش كسر.
export async function emitLiveAttendance(orgId: string, section: { id: string; schoolId: string; unitId: string | null }, s: { id: string; title: string; startsAt: Date; endsAt: Date }, rows: { studentId: string; present: boolean; joinedAt: Date | null }[]) {
  if (!rows.length || !(await hasLink(orgId))) return 0;
  const [ids, unit] = await Promise.all([smsIds(orgId, rows.map((r) => r.studentId)), section.unitId ? prisma.unit.findUnique({ where: { id: section.unitId }, select: { externalId: true } }) : null]);
  const classId = unit?.externalId?.startsWith("section:") ? unit.externalId.slice(8) : null;
  let n = 0;
  for (const r of rows) {
    const ext = ids.get(r.studentId);
    if (!ext) continue;
    n += await emitEvent(orgId, "live_session.attendance", { studentId: ext, classId, sessionId: s.id, title: s.title, date: s.startsAt.toISOString().slice(0, 10), startsAt: s.startsAt.toISOString(), endsAt: s.endsAt.toISOString(), status: r.present ? "present" : "absent", joinedAt: r.joinedAt?.toISOString() ?? null, externalRef: `${s.id}:${r.studentId}` }, { schoolId: section.schoolId });
  }
  return n;
}

// درجة اختبار (LMS إلى SMS): grade.posted بنوع "quiz" (SMS بيقبل assignment|quiz|exam|final). كل محاولة منتهية حدث بمرجعها
// (معرّف المحاولة)، فمحاولتين لنفس الاختبار = حدثين، وSMS هو اللي يقرر يعرض آخر واحدة أو أعلى واحدة.
export async function emitQuizGrade(orgId: string, section: { id: string; schoolId: string; courseId: string }, quiz: { title: string }, attempt: { id: string; studentId: string; score: Prisma.Decimal | null; maxScore: Prisma.Decimal | null }, at = new Date()) {
  if (attempt.score === null || attempt.maxScore === null || !attempt.maxScore.gt(0) || !(await hasLink(orgId))) return 0;
  const [course, ids] = await Promise.all([prisma.course.findUniqueOrThrow({ where: { id: section.courseId }, select: { code: true, name: true } }), smsIds(orgId, [attempt.studentId])]);
  const ext = ids.get(attempt.studentId);
  if (!ext) return 0;
  return emitEvent(orgId, "grade.posted", { studentId: ext, courseName: course.name, courseCode: course.code.toUpperCase(), title: quiz.title, kind: "quiz", score: dec(attempt.score), maxScore: dec(attempt.maxScore), externalRef: attempt.id, postedAt: at.toISOString() }, { schoolId: section.schoolId, now: at });
}

// إكمال مقرر (LMS إلى SMS): الطالب خلّص كل الدروس المنشورة واتثبّت له تقدير نهائي. إشارة بس (SMS بيعرضها في ملف الطالب
// ومبتدخلش في المعدل). مرة واحدة لكل (شعبة، طالب): المرجع ثابت، وبنتأكد إنه ماتبعتش قبل كده.
export async function emitCourseCompleted(orgId: string, section: { id: string; schoolId: string; courseId: string; termId: string; parentId: string | null }, studentIds: string[], at = new Date()) {
  if (!studentIds.length || !(await hasLink(orgId))) return 0;
  const lessonSections = [section.id, ...(section.parentId ? [section.parentId] : [])];
  const lessons = await prisma.lesson.findMany({ where: { sectionId: { in: lessonSections }, publishedAt: { not: null } }, select: { id: true } });
  if (!lessons.length) return 0; // مقرر من غير دروس مالوش «إكمال»
  const [course, term, ids, grades] = await Promise.all([
    prisma.course.findUniqueOrThrow({ where: { id: section.courseId }, select: { code: true, name: true } }),
    prisma.term.findUniqueOrThrow({ where: { id: section.termId }, select: { name: true } }),
    smsIds(orgId, studentIds),
    prisma.sectionGrade.findMany({ where: { sectionId: section.id, studentId: { in: studentIds } }, select: { studentId: true, percent: true, letter: true } }),
  ]);
  let n = 0;
  for (const g of grades) {
    const ext = ids.get(g.studentId);
    if (!ext) continue;
    const done = await prisma.lessonProgress.count({ where: { studentId: g.studentId, lessonId: { in: lessons.map((l) => l.id) } } });
    if (done < lessons.length) continue;
    const ref = `course:${section.id}:${g.studentId}`;
    if (await prisma.integrationOutbox.findFirst({ where: { orgId, type: "course.completed", payload: { path: ["data", "externalRef"], equals: ref } }, select: { id: true } })) continue;
    n += await emitEvent(orgId, "course.completed", { studentId: ext, courseCode: course.code.toUpperCase(), courseName: course.name, termName: term.name, finalPercent: dec(g.percent), letter: g.letter, completedAt: at.toISOString(), externalRef: ref }, { schoolId: section.schoolId, now: at });
  }
  return n;
}
