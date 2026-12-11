import { Prisma, type Unit } from "@prisma/client";
import { prisma } from "../core/db";
import { getSetting } from "../core/settings";
import type { Locale } from "@lms/shared";
import { nudge, notify } from "./notifications/engine";
import { renderTemplate } from "./notifications/templates";

// الترقية السنوية: الطالب بيترقى لو عدد المواد اللي رسب فيها ≤ الحد المسموح، وكل مواده درجاتها النهائية اتقفلت.
// الأرقام من إعدادات المنصة (promotion.defaults) وتتغيّر للمؤسسة من policy. الافتراضي مقترح ومحتاج موافقة أحمد.
export type Policy = { auto: boolean; passPercent: number; maxFailedSubjects: number };
export const POLICY_FALLBACK: Policy = { auto: true, passPercent: 50, maxFailedSubjects: 0 };

export async function policyFor(orgId: string): Promise<Policy> {
  const [platform, org] = await Promise.all([getSetting<Partial<Policy>>("promotion.defaults", {}), prisma.organization.findUnique({ where: { id: orgId }, select: { promotionPolicy: true } })]);
  return { ...POLICY_FALLBACK, ...platform, ...((org?.promotionPolicy as Partial<Policy> | null) ?? {}) };
}

export const isSmsManaged = async (orgId: string) => !!(await prisma.productLink.findFirst({ where: { organizationId: orgId, product: "sms", status: "active", mode: "live" }, select: { id: true } }));

// الوحدة التالية: نفس الأب والنوع، والأعلى مباشرة في gradeLevel (أو في الترتيب لو مفيش gradeLevel). الفصول (class) مش بتتحسب تلقائيًا.
export function nextUnit(u: Unit, siblings: Unit[]): Unit | null {
  if (!["grade", "level"].includes(u.kind)) return null;
  const peers = siblings.filter((s) => s.id !== u.id && s.parentId === u.parentId && s.kind === u.kind && s.schoolId === u.schoolId);
  const key = (x: Unit) => (x.gradeLevel ?? null);
  if (key(u) !== null) { const up = peers.filter((p) => key(p) !== null && key(p)! > key(u)!).sort((a, b) => key(a)! - key(b)!); return up[0] ?? null; }
  const up = peers.filter((p) => key(p) === null && (p.sortOrder > u.sortOrder)).sort((a, b) => a.sortOrder - b.sortOrder);
  return up[0] ?? null;
}

export type Mapping = { fromUnitId: string; toUnitId?: string | null; graduate?: boolean };
export type Outcome = "promoted" | "repeated" | "graduated" | "incomplete" | "needs_mapping" | "no_target";
export type Row = { studentId: string; name: string; fromUnitId: string | null; toUnitId: string | null; outcome: Outcome; failedSubjects: number; reason: string | null; done: boolean };

// تقييم كل طلاب سنة دراسية (من غير تغيير أي حاجة)
export async function evaluate(orgId: string, yearId: string, mappings: Mapping[] = [], schoolIds?: string[]): Promise<{ policy: Policy; rows: Row[] }> {
  const policy = await policyFor(orgId);
  const year = await prisma.academicYear.findFirst({ where: { id: yearId, orgId } });
  if (!year) throw new Error("year_not_found");
  const [units, students, prior] = await Promise.all([
    prisma.unit.findMany({ where: { orgId, ...(schoolIds ? { schoolId: { in: schoolIds } } : {}) } }),
    prisma.studentProfile.findMany({ where: { orgId, status: "active", unitId: { not: null }, user: { status: "active" }, ...(schoolIds ? { schoolId: { in: schoolIds } } : {}) }, select: { userId: true, unitId: true, user: { select: { name: true } } } }),
    prisma.studentPromotion.findMany({ where: { orgId, yearId }, select: { studentId: true, outcome: true } }),
  ]);
  const doneSet = new Set(prior.filter((p) => ["promoted", "repeated", "graduated"].includes(p.outcome)).map((p) => p.studentId));
  const byId = new Map(units.map((u) => [u.id, u]));
  const map = new Map(mappings.map((m) => [m.fromUnitId, m]));
  // مقررات السنة (الأم بس) وحالة إقفالها، وتسجيلات الطلاب فيها
  const sections = await prisma.section.findMany({ where: { orgId, term: { yearId } }, select: { id: true, parentId: true, gradesFinalizedAt: true } });
  const top = new Map(sections.map((s) => [s.id, s.parentId ?? s.id]));
  const finalized = new Map(sections.filter((s) => !s.parentId).map((s) => [s.id, !!s.gradesFinalizedAt]));
  const ids = students.map((s) => s.userId);
  const [enr, grades] = await Promise.all([
    prisma.enrollment.findMany({ where: { orgId, studentId: { in: ids }, sectionId: { in: sections.map((s) => s.id) }, status: { in: ["active", "completed"] } }, select: { studentId: true, sectionId: true } }),
    prisma.sectionGrade.findMany({ where: { orgId, studentId: { in: ids }, sectionId: { in: [...finalized.keys()] } }, select: { studentId: true, sectionId: true, percent: true } }),
  ]);
  const secOf = new Map<string, Set<string>>();
  for (const e of enr) { const t = top.get(e.sectionId); if (t) (secOf.get(e.studentId) ?? secOf.set(e.studentId, new Set()).get(e.studentId)!).add(t); }
  const gradeOf = new Map(grades.map((g) => [`${g.studentId}:${g.sectionId}`, g.percent]));

  const rows: Row[] = students.map((s) => {
    const from = byId.get(s.unitId!)!;
    const base = { studentId: s.userId, name: s.user.name, fromUnitId: from?.id ?? null, toUnitId: null as string | null, failedSubjects: 0, reason: null as string | null, done: doneSet.has(s.userId) };
    if (!from) return { ...base, outcome: "needs_mapping" as const, reason: "unit_missing" };
    const my = [...(secOf.get(s.userId) ?? [])];
    if (!my.length) return { ...base, outcome: "incomplete" as const, reason: "no_enrollments_in_year" };
    const notFinal = my.filter((id) => !finalized.get(id) || !gradeOf.has(`${s.userId}:${id}`));
    if (notFinal.length) return { ...base, outcome: "incomplete" as const, reason: `grades_not_finalized:${notFinal.length}` };
    const failed = my.filter((id) => gradeOf.get(`${s.userId}:${id}`)!.lt(policy.passPercent)).length;
    if (failed > policy.maxFailedSubjects) return { ...base, outcome: "repeated" as const, failedSubjects: failed, toUnitId: from.id, reason: "failed_subjects" };
    const m = map.get(from.id);
    if (m?.graduate) return { ...base, outcome: "graduated" as const, failedSubjects: failed };
    const to = m?.toUnitId ? byId.get(m.toUnitId) : nextUnit(from, units);
    if (m?.toUnitId && (!to || to.schoolId !== from.schoolId)) return { ...base, outcome: "needs_mapping" as const, failedSubjects: failed, reason: "invalid_target" };
    if (!to) return { ...base, outcome: ["grade", "level"].includes(from.kind) ? "no_target" : "needs_mapping", failedSubjects: failed, reason: ["grade", "level"].includes(from.kind) ? "no_next_unit" : "class_needs_mapping" };
    return { ...base, outcome: "promoted" as const, failedSubjects: failed, toUnitId: to.id };
  });
  return { policy, rows };
}

// تنفيذ الترقية: بيكتب النتيجة لكل طالب، ويحرّك الوحدة للناجحين، ويقفل تسجيلات السنة، ويبلّغ الطالب وأولياء الأمر.
export async function runPromotion(orgId: string, yearId: string, opts: { mappings?: Mapping[]; schoolIds?: string[]; mode: "manual" | "auto"; actorId?: string | null; now?: Date }) {
  const { rows } = await evaluate(orgId, yearId, opts.mappings ?? [], opts.schoolIds);
  const now = opts.now ?? new Date();
  const todo = rows.filter((r) => !r.done);
  const counts: Record<string, number> = {};
  for (const r of todo) counts[r.outcome] = (counts[r.outcome] ?? 0) + 1;
  const final = todo.filter((r) => ["promoted", "repeated", "graduated"].includes(r.outcome));
  for (let i = 0; i < final.length; i += 100) {
    const chunk = final.slice(i, i + 100);
    await prisma.$transaction(async (tx) => {
      for (const r of chunk) {
        if (r.outcome === "promoted") await tx.studentProfile.update({ where: { userId: r.studentId }, data: { unitId: r.toUnitId } });
        if (r.outcome === "graduated") await tx.studentProfile.update({ where: { userId: r.studentId }, data: { status: "graduated" } });
        await tx.enrollment.updateMany({ where: { studentId: r.studentId, status: "active", section: { term: { yearId } } }, data: { status: "completed" } });
        await tx.studentPromotion.upsert({ where: { orgId_yearId_studentId: { orgId, yearId, studentId: r.studentId } }, update: { outcome: r.outcome, fromUnitId: r.fromUnitId, toUnitId: r.toUnitId, failedSubjects: r.failedSubjects, reason: r.reason, mode: opts.mode, runBy: opts.actorId ?? null, at: now }, create: { orgId, yearId, studentId: r.studentId, outcome: r.outcome, fromUnitId: r.fromUnitId, toUnitId: r.toUnitId, failedSubjects: r.failedSubjects, reason: r.reason, mode: opts.mode, runBy: opts.actorId ?? null, at: now } });
      }
    }, { timeout: 60000 });
  }
  // المعلّق بيتسجّل عشان يظهر للمدير (من غير ما يتحرك الطالب)
  for (const r of todo.filter((x) => !["promoted", "repeated", "graduated"].includes(x.outcome))) {
    await prisma.studentPromotion.upsert({ where: { orgId_yearId_studentId: { orgId, yearId, studentId: r.studentId } }, update: { outcome: r.outcome, reason: r.reason, fromUnitId: r.fromUnitId, mode: opts.mode, at: now }, create: { orgId, yearId, studentId: r.studentId, outcome: r.outcome, fromUnitId: r.fromUnitId, reason: r.reason, mode: opts.mode, runBy: opts.actorId ?? null, at: now } });
  }
  // إشعار الطالب وأولياء أمره (إشعار واحد لكل طالب، بلغة المستلم)
  if (final.length) {
    const toNames = new Map((await prisma.unit.findMany({ where: { orgId, id: { in: [...new Set(final.map((r) => r.toUnitId).filter(Boolean) as string[])] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const guardians = await prisma.guardianLink.findMany({ where: { studentId: { in: final.map((r) => r.studentId) } }, select: { guardianId: true, studentId: true } });
    for (const r of final) {
      const to = [r.studentId, ...guardians.filter((g) => g.studentId === r.studentId).map((g) => g.guardianId)];
      const users = await prisma.user.findMany({ where: { id: { in: to }, status: "active" }, select: { id: true, locale: true } });
      for (const u of users) {
        const m = renderTemplate("promotion.result", { student: r.name, outcome: r.outcome, unit: r.toUnitId ? toNames.get(r.toUnitId) ?? "" : "" }, (u.locale === "en" ? "en" : "ar") as Locale);
        await notify({ orgId, recipients: [u.id], type: "promotion.result", category: m.category, title: m.title, body: m.body, inApp: m.inApp });
      }
    }
    nudge();
  }
  return { counts, processed: final.length, skipped: rows.length - todo.length };
}
export type { Prisma };
