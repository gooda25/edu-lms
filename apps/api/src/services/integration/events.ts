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
