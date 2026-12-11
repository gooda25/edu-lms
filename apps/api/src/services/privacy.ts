import { prisma } from "../core/db";
import { removeStoredFile } from "../core/uploads";

// حقوق الأفراد (قانون 151 في مصر، PDPL في الخليج، GDPR في أوروبا): تصدير بيانات الشخص ومسح هويته.
// المسح بيشيل الهوية والمحتوى الشخصي ويحتفظ بالسجل الأكاديمي (درجات، تسجيلات) من غير اسم ولا اتصال.
export const ERASED_NAME = "بيانات محذوفة"; // نفس النص اللي SMS بيبعته في حدث الحذف

const redact = "[محذوف]";

export async function exportPerson(orgId: string, userId: string) {
  const u = await prisma.user.findFirst({ where: { id: userId, orgId }, select: { id: true, kind: true, name: true, email: true, phone: true, locale: true, status: true, createdAt: true, erasedAt: true, source: true, externalId: true, schoolId: true } });
  if (!u) return null;
  const [profile, guardianOf, guardians, consents, enrollments, submissions, attempts, grades, finals, lessonProgress, messages, notifications, prefs, devices, attendance, holds] = await Promise.all([
    prisma.studentProfile.findUnique({ where: { userId } }),
    prisma.guardianLink.findMany({ where: { guardianId: userId } }),
    prisma.guardianLink.findMany({ where: { studentId: userId }, include: { guardian: { select: { id: true, name: true, email: true, phone: true } } } }),
    prisma.consent.findMany({ where: { orgId, OR: [{ guardianId: userId }, { studentId: userId }] } }),
    prisma.enrollment.findMany({ where: { studentId: userId }, include: { section: { select: { name: true, course: { select: { code: true, name: true } } } } } }),
    prisma.submission.findMany({ where: { studentId: userId }, include: { assignment: { select: { title: true } } } }),
    prisma.quizAttempt.findMany({ where: { studentId: userId }, include: { quiz: { select: { title: true } } } }),
    prisma.manualGrade.findMany({ where: { studentId: userId } }),
    prisma.sectionGrade.findMany({ where: { studentId: userId } }),
    prisma.lessonProgress.findMany({ where: { studentId: userId } }),
    prisma.message.findMany({ where: { senderId: userId }, select: { id: true, threadId: true, body: true, createdAt: true } }),
    prisma.notification.findMany({ where: { recipientId: userId }, select: { id: true, type: true, category: true, title: true, body: true, createdAt: true } }),
    prisma.notificationPreference.findMany({ where: { recipientId: userId } }),
    prisma.pushDevice.findMany({ where: { userId }, select: { platform: true, createdAt: true } }),
    prisma.attendanceRecord.findMany({ where: { orgId, studentId: userId } }),
    prisma.accessHold.findMany({ where: { orgId, studentId: userId }, select: { status: true, since: true, releasedAt: true } }),
  ]);
  return {
    exportedAt: new Date().toISOString(), format: "lms-person-export/v1",
    person: u, studentProfile: profile ? { ...profile, nationalIdEnc: undefined, nationalIdHash: undefined, nationalIdOnFile: !!profile.nationalIdEnc } : null,
    guardianLinks: { asGuardian: guardianOf.map((g) => ({ studentId: g.studentId, relation: g.relation })), guardians: guardians.map((g) => ({ ...g.guardian, relation: g.relation })) },
    consents, enrollments: enrollments.map((e) => ({ status: e.status, enrolledAt: e.enrolledAt, course: e.section.course, section: e.section.name })),
    submissions: submissions.map((s) => ({ assignment: s.assignment.title, attempt: s.attempt, text: s.text, fileIds: s.fileIds, submittedAt: s.submittedAt, late: s.late, score: s.score, feedback: s.feedback })),
    quizAttempts: attempts.map((a) => ({ quiz: a.quiz.title, attempt: a.attempt, status: a.status, score: a.score, maxScore: a.maxScore, startedAt: a.startedAt, submittedAt: a.submittedAt })),
    manualGrades: grades, finalGrades: finals.map((g) => ({ sectionId: g.sectionId, percent: g.percent, letter: g.letter, points: g.points })),
    lessonProgress, messagesSent: messages, notifications, notificationPreferences: prefs, pushDevices: devices, attendance, accessHolds: holds,
  };
}

// مسح هوية شخص (طالب أو ولي أمر). متكرر الاستدعاء من غير ضرر.
export async function erasePerson(orgId: string, userId: string): Promise<{ erased: boolean; already?: boolean; reason?: string }> {
  const u = await prisma.user.findFirst({ where: { id: userId, orgId }, select: { id: true, kind: true, erasedAt: true } });
  if (!u) return { erased: false, reason: "not_found" };
  if (u.erasedAt) return { erased: true, already: true };
  if (!["student", "guardian"].includes(u.kind)) return { erased: false, reason: "kind_not_supported" };
  const files = await prisma.fileObject.findMany({ where: { orgId, createdBy: userId }, select: { id: true, path: true } });
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { name: ERASED_NAME, email: `erased-${userId}@noreply.invalid`, phone: null, passwordHash: "!erased", totpSecret: null, totpEnabled: false, status: "suspended", erasedAt: now } });
    await tx.studentProfile.updateMany({ where: { userId }, data: { studentNo: `ERASED-${userId.slice(0, 8)}`, gender: null, birthDate: null, nationalIdEnc: null, nationalIdHash: null } });
    await tx.refreshToken.deleteMany({ where: { userId } });
    await tx.passwordReset.deleteMany({ where: { userId } });
    await tx.ssoTicket.deleteMany({ where: { userId } });
    await tx.pushDevice.deleteMany({ where: { userId } });
    await tx.notificationPreference.deleteMany({ where: { recipientId: userId } });
    // الإشعارات: بنمسح المحتوى ونسيب السطر (سجل التسليم لا يتعدّل)
    await tx.notification.updateMany({ where: { recipientId: userId }, data: { title: redact, body: redact } });
    await tx.message.updateMany({ where: { senderId: userId }, data: { body: redact } });
    await tx.submission.updateMany({ where: { studentId: userId }, data: { text: null, fileIds: [], feedback: null } });
    await tx.quizAttempt.updateMany({ where: { studentId: userId }, data: { answers: {} } });
    await tx.guardianLink.deleteMany({ where: { OR: [{ guardianId: userId }, { studentId: userId }] } });
    await tx.consent.updateMany({ where: { OR: [{ guardianId: userId }, { studentId: userId }], withdrawnAt: null }, data: { withdrawnAt: now } });
    await tx.advisorLink.deleteMany({ where: { OR: [{ advisorId: userId }, { studentId: userId }] } });
  });
  for (const f of files) await removeStoredFile(f);
  return { erased: true };
}
