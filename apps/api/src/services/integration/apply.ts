import type { Prisma, ProductLink } from "@prisma/client";
import { prisma } from "../../core/db";
import { ERASED_NAME, erasePerson } from "../privacy";

// تطبيق أحداث SMS (الأشخاص والهيكل والحضور) على بيانات LMS. كل حدث "إنشاء" هنا upsert بالمعرّف الخارجي
// لأن التسليم at-least-once ومن غير ترتيب. لو الحدث محتاج حاجة لسه ما وصلتش بنرمي Pending وبنعيده بعدين.
export class Pending extends Error {}
export type Ev = { id: string; type: string; occurredAt: Date; schoolId: string | null; data: any };

const DATE = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s) ? new Date(s.slice(0, 10) + "T00:00:00Z") : null);
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const lc = (v: string) => v.toLowerCase();
const UNUSABLE = "!sms-managed"; // مش hash صالح: الحساب مبيدخلش بكلمة سر لحد الدعوة أو الدخول الموحد
const KINDS = new Set(["stage", "grade", "faculty", "department", "program", "level", "class"]);

async function schoolFor(link: ProductLink, evSchoolId: string | null): Promise<string> {
  if (link.schoolId) return link.schoolId;
  const schools = await prisma.school.findMany({ where: { orgId: link.organizationId }, select: { id: true }, take: 2 });
  if (schools.length === 1) return schools[0]!.id;
  if (evSchoolId) {
    const l = await prisma.productLink.findFirst({ where: { organizationId: link.organizationId, product: "sms", externalSchoolId: evSchoolId, schoolId: { not: null } } });
    if (l?.schoolId) return l.schoolId;
  }
  throw new Pending("school_unresolved");
}

async function roleId(orgId: string, key: "student" | "guardian") {
  return (await prisma.role.findFirst({ where: { orgId, key }, select: { id: true } }))?.id ?? null;
}

const userBy = (orgId: string, kind: string, externalId: string) => prisma.user.findFirst({ where: { orgId, source: "sms", kind, externalId } });

// بريد المستخدم: بريد SMS لو فاضي عندنا، وإلا عنوان مؤقت مش قابل للاستلام
async function emailFor(orgId: string, wanted: string, fallback: string, selfId?: string) {
  const e = lc(wanted);
  if (e) { const clash = await prisma.user.findUnique({ where: { orgId_email: { orgId, email: e } }, select: { id: true } }); if (!clash || clash.id === selfId) return e; }
  return fallback;
}

async function yearBy(orgId: string, externalId: string) {
  const y = await prisma.academicYear.findFirst({ where: { orgId, source: "sms", externalId } });
  if (!y) throw new Pending("year_missing");
  return y;
}
async function unitBy(orgId: string, externalId: string) {
  return prisma.unit.findFirst({ where: { orgId, source: "sms", externalId } });
}

async function setCurrentYear(orgId: string, id: string) {
  await prisma.$transaction([prisma.academicYear.updateMany({ where: { orgId, isCurrent: true, id: { not: id } }, data: { isCurrent: false } }), prisma.academicYear.update({ where: { id }, data: { isCurrent: true } })]);
}

async function applyStudent(link: ProductLink, ev: Ev) {
  const d = ev.data, orgId = link.organizationId, ext = str(d.studentId);
  if (!ext) throw new Error("studentId_missing");
  const schoolId = await schoolFor(link, ev.schoolId);
  // أي وحدة الطالب: الفصل (section) أو الوحدة (unit)، وفي الترقية الوحدة الجديدة
  const unitKey = ev.type === "student.promoted" ? (d.toUnitId ? str(d.toUnitId) : null) : d.sectionId ? `section:${str(d.sectionId)}` : d.unitId ? str(d.unitId) : null;
  const unit = unitKey ? await unitBy(orgId, unitKey) : null;
  const status = ev.type === "student.graduated" ? "graduated" : ev.type === "student.promoted" ? (d.outcome === "graduated" ? "graduated" : "active") : ["active", "graduated", "transferred", "withdrawn"].includes(str(d.status)) ? str(d.status) : undefined;
  const name = str(d.fullName) || undefined, code = str(d.code) || undefined;
  let u = await userBy(orgId, "student", ext);
  // SMS مسح هوية الشخص عنده (اسم «بيانات محذوفة»): بنمسح بياناته عندنا كمان، وبعدها منقبلش أي تحديث لنفس الشخص
  if (u?.erasedAt) return;
  if (name === ERASED_NAME) { if (u) await erasePerson(orgId, u.id); return; }
  if (!u) {
    if (!name || !code) throw new Pending("student_incomplete"); // حدث تحديث وصل قبل الإنشاء
    const email = await emailFor(orgId, str(d.email), `sms-${ext}@noreply.invalid`);
    const rid = await roleId(orgId, "student");
    u = await prisma.$transaction(async (tx) => {
      const nu = await tx.user.create({ data: { orgId, schoolId, email, name, passwordHash: UNUSABLE, kind: "student", source: "sms", externalId: ext, locale: "ar" } });
      await tx.studentProfile.create({ data: { userId: nu.id, orgId, schoolId, studentNo: code, unitId: unit?.id ?? null, status: status ?? "active", gender: str(d.gender) || null, birthDate: DATE(d.birthDate) } });
      if (rid) await tx.userRole.create({ data: { userId: nu.id, roleId: rid } });
      return nu;
    });
  } else {
    await prisma.$transaction(async (tx) => {
      const email = d.email ? await emailFor(orgId, str(d.email), u!.email, u!.id) : u!.email;
      await tx.user.update({ where: { id: u!.id }, data: { name: name ?? u!.name, email } });
      await tx.studentProfile.update({ where: { userId: u!.id }, data: { ...(code ? { studentNo: code } : {}), ...(unitKey && unit ? { unitId: unit.id } : {}), ...(ev.type === "student.promoted" && !d.toUnitId ? { unitId: null } : {}), ...(status ? { status } : {}), ...(d.gender ? { gender: str(d.gender) } : {}), ...(DATE(d.birthDate) ? { birthDate: DATE(d.birthDate)! } : {}) } });
    });
  }
  if (status && status !== "active") {
    await prisma.enrollment.updateMany({ where: { studentId: u.id, status: "active" }, data: { status: status === "graduated" ? "completed" : "dropped" } });
    if (status !== "graduated") { await prisma.user.update({ where: { id: u.id }, data: { status: "suspended" } }); await prisma.refreshToken.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: new Date() } }); }
  } else if (status === "active") await prisma.user.update({ where: { id: u.id }, data: { status: "active" } });
  if (unitKey && !unit) throw new Pending("unit_missing"); // اتحفظ الطالب، والوحدة هتتربط لما توصل
}

async function applyGuardian(link: ProductLink, ev: Ev) {
  const d = ev.data, orgId = link.organizationId;
  if (ev.type === "guardian.linked" || ev.type === "guardian.unlinked") {
    const g = await userBy(orgId, "guardian", str(d.guardianId)), s = await userBy(orgId, "student", str(d.studentId));
    if (!g || !s) throw new Pending("person_missing");
    if (ev.type === "guardian.unlinked") { await prisma.guardianLink.deleteMany({ where: { guardianId: g.id, studentId: s.id } }); return; }
    const relation = ["father", "mother", "other"].includes(str(d.relation)) ? str(d.relation) : "other";
    await prisma.guardianLink.upsert({ where: { guardianId_studentId: { guardianId: g.id, studentId: s.id } }, update: { relation, isPrimary: !!d.isPrimary }, create: { guardianId: g.id, studentId: s.id, relation, isPrimary: !!d.isPrimary } });
    return;
  }
  const ext = str(d.guardianId);
  if (!ext) throw new Error("guardianId_missing");
  const schoolId = await schoolFor(link, ev.schoolId);
  const u = await userBy(orgId, "guardian", ext);
  const name = str(d.fullName) || undefined;
  if (u?.erasedAt) return;
  if (name === ERASED_NAME) { if (u) await erasePerson(orgId, u.id); return; }
  if (!u) {
    if (!name) throw new Pending("guardian_incomplete");
    const email = await emailFor(orgId, str(d.email), `sms-${ext}@noreply.invalid`);
    const rid = await roleId(orgId, "guardian");
    await prisma.$transaction(async (tx) => {
      const nu = await tx.user.create({ data: { orgId, schoolId, email, name, phone: str(d.phone, 30) || null, passwordHash: UNUSABLE, kind: "guardian", source: "sms", externalId: ext, locale: "ar" } });
      if (rid) await tx.userRole.create({ data: { userId: nu.id, roleId: rid } });
    });
  } else {
    const email = d.email ? await emailFor(orgId, str(d.email), u.email, u.id) : u.email;
    await prisma.user.update({ where: { id: u.id }, data: { name: name ?? u.name, email, ...(d.phone ? { phone: str(d.phone, 30) } : {}) } });
  }
}

export async function applyEvent(link: ProductLink, ev: Ev): Promise<void> {
  const orgId = link.organizationId, d = ev.data ?? {};
  switch (ev.type) {
    case "academic_year.created": {
      const ext = str(d.academicYearId), name = str(d.name), s = DATE(d.startDate), e = DATE(d.endDate);
      if (!ext || !name || !s || !e) throw new Error("year_invalid");
      const cur = await prisma.academicYear.findFirst({ where: { orgId, OR: [{ source: "sms", externalId: ext }, { name }] } });
      const y = cur ? await prisma.academicYear.update({ where: { id: cur.id }, data: { name, startsOn: s, endsOn: e, source: "sms", externalId: ext } }) : await prisma.academicYear.create({ data: { orgId, name, startsOn: s, endsOn: e, source: "sms", externalId: ext } });
      if (d.isCurrent) await setCurrentYear(orgId, y.id);
      return;
    }
    case "academic_year.current_changed": await setCurrentYear(orgId, (await yearBy(orgId, str(d.academicYearId))).id); return;
    case "term.created": {
      const y = await yearBy(orgId, str(d.academicYearId));
      const ext = str(d.termId), name = str(d.name), s = DATE(d.startDate), e = DATE(d.endDate);
      if (!ext || !name || !s || !e) throw new Error("term_invalid");
      const cur = await prisma.term.findFirst({ where: { orgId, OR: [{ source: "sms", externalId: ext }, { yearId: y.id, name }] } });
      if (cur) await prisma.term.update({ where: { id: cur.id }, data: { yearId: y.id, name, startsOn: s, endsOn: e, source: "sms", externalId: ext } });
      else await prisma.term.create({ data: { orgId, yearId: y.id, name, startsOn: s, endsOn: e, source: "sms", externalId: ext } });
      return;
    }
    case "unit.created": case "unit.updated": case "section.created": {
      const isSection = ev.type === "section.created";
      const schoolId = await schoolFor(link, ev.schoolId);
      const ext = isSection ? `section:${str(d.sectionId)}` : str(d.unitId);
      const parentKey = isSection ? str(d.unitId) : d.parentId ? str(d.parentId) : "";
      const parent = parentKey ? await unitBy(orgId, parentKey) : null;
      if (parentKey && !parent) throw new Pending("parent_missing");
      const kind = isSection ? "class" : KINDS.has(str(d.kind)) ? str(d.kind) : "grade";
      const name = str(d.name);
      if (!name || ext === "section:") throw new Error("unit_invalid");
      const gl = Number.isInteger(d.gradeLevel) && d.gradeLevel >= 1 && d.gradeLevel <= 20 ? (d.gradeLevel as number) : null;
      const data = { parentId: parent?.id ?? null, kind, name, code: str(d.code, 40) || null, sortOrder: Number.isInteger(d.sortOrder) ? d.sortOrder : 0, gradeLevel: gl, source: "sms", externalId: ext };
      const cur = await prisma.unit.findFirst({ where: { orgId, OR: [{ source: "sms", externalId: ext }, { schoolId, parentId: parent?.id ?? null, name }] } });
      if (cur) await prisma.unit.update({ where: { id: cur.id }, data }); else await prisma.unit.create({ data: { orgId, schoolId, ...data } });
      return;
    }
    case "unit.deleted": {
      const u = await unitBy(orgId, str(d.unitId));
      if (u && !(await prisma.course.count({ where: { unitId: u.id } })) && !(await prisma.section.count({ where: { unitId: u.id } })) && !(await prisma.unit.count({ where: { parentId: u.id } }))) await prisma.unit.delete({ where: { id: u.id } });
      return;
    }
    case "student.enrolled": case "student.updated": case "student.transferred": case "student.graduated": case "student.promoted": case "student.section_changed":
      return applyStudent(link, ev);
    case "guardian.created": case "guardian.updated": case "guardian.linked": case "guardian.unlinked":
      return applyGuardian(link, ev);
    case "student.access_held": case "student.access_released": {
      const holdId = str(d.holdId), ext = str(d.studentId);
      if (!holdId || !ext) throw new Error("hold_invalid");
      const st = await userBy(orgId, "student", ext);
      if (!st) throw new Pending("student_missing");
      const released = ev.type === "student.access_released";
      // الفك بيكسب دايمًا مهما كان ترتيب الوصول (حدث إيقاف قديم ميرجّعش إيقاف اتفكّ)
      await prisma.accessHold.upsert({ where: { orgId_holdId: { orgId, holdId } },
        update: released ? { status: "released", releasedAt: new Date(str(d.releasedAt) || Date.now()) } : {},
        create: released ? { orgId, studentId: st.id, holdId, status: "released", releasedAt: new Date(str(d.releasedAt) || Date.now()) } : { orgId, studentId: st.id, holdId, status: "active", since: new Date(str(d.since) || Date.now()) } });
      // بنقفل جلسات الطالب المفتوحة عشان الإيقاف يسري فورًا لو المؤسسة بتستقبله
      if (!released && (await prisma.organization.findUnique({ where: { id: orgId }, select: { honorAccessHolds: true } }))?.honorAccessHolds) await prisma.refreshToken.updateMany({ where: { userId: st.id, revokedAt: null }, data: { revokedAt: new Date() } });
      return;
    }
    case "attendance.recorded": {
      const recs: any[] = Array.isArray(d.records) ? d.records : [];
      const date = DATE(d.date), cls = `section:${str(d.sectionId)}`;
      if (!date || cls === "section:") throw new Error("attendance_invalid");
      const users = new Map((await prisma.user.findMany({ where: { orgId, source: "sms", kind: "student", externalId: { in: recs.map((r) => str(r.studentId)) } }, select: { id: true, externalId: true } })).map((u) => [u.externalId!, u.id]));
      let missing = 0;
      for (const r of recs) {
        const uid = users.get(str(r.studentId)), status = str(r.status);
        if (!uid) { missing++; continue; }
        if (!["present", "absent", "late", "excused"].includes(status)) continue;
        await prisma.attendanceRecord.upsert({ where: { classExternalId_studentId_date: { classExternalId: cls, studentId: uid, date } }, update: { status, recordedAt: new Date() }, create: { orgId, classExternalId: cls, studentId: uid, date, status } });
      }
      if (missing) throw new Pending("student_missing");
      return;
    }
    default: return; // أحداث مش لـLMS (مالية وغيرها): بنقبلها ومنعملش بيها حاجة
  }
}

// الأنواع اللي LMS بيتعامل معاها. أي نوع تاني بيتردّ عليه 202 {ok:true, ignored:true} (نفس صيغة مكتباتي) ومبيتخزّنش.
export const HANDLED_TYPES = new Set([
  "academic_year.created", "academic_year.current_changed", "term.created", "unit.created", "unit.updated", "unit.deleted", "section.created",
  "student.enrolled", "student.updated", "student.transferred", "student.graduated", "student.promoted", "student.section_changed",
  "student.access_held", "student.access_released", "guardian.created", "guardian.updated", "guardian.linked", "guardian.unlinked", "attendance.recorded",
]);
const MAX_ATTEMPTS = 20;
// نسجّل نتيجة تطبيق الحدث على سطر الصندوق
export async function applyInbox(link: ProductLink, row: { id: string; type: string; occurredAt: Date; payload: unknown; attempts: number }) {
  const p = row.payload as { schoolId?: string | null; data?: unknown; id: string };
  try {
    await applyEvent(link, { id: p.id, type: row.type, occurredAt: row.occurredAt, schoolId: p.schoolId ?? null, data: p.data });
    await prisma.integrationInbox.update({ where: { id: row.id }, data: { status: "applied", appliedAt: new Date(), lastError: null, attempts: { increment: 1 } } });
    return "applied" as const;
  } catch (e) {
    const pending = e instanceof Pending;
    const attempts = row.attempts + 1;
    await prisma.integrationInbox.update({ where: { id: row.id }, data: { status: pending && attempts < MAX_ATTEMPTS ? "pending" : "failed", attempts, lastError: (e instanceof Error ? e.message : "error").slice(0, 300) } });
    return pending ? ("pending" as const) : ("failed" as const);
  }
}

// إعادة الأحداث المعلّقة والفاشلة: بترتيب الوصول، وبحد أقصى لكل دورة
export async function retryInbox(orgId: string, limit = 200, onlyPending = true) {
  const rows = await prisma.integrationInbox.findMany({ where: { orgId, status: onlyPending ? "pending" : { in: ["pending", "failed"] }, attempts: { lt: MAX_ATTEMPTS } }, orderBy: { receivedAt: "asc" }, take: limit });
  const links = new Map((await prisma.productLink.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.linkId))] }, mode: "live" } })).map((l) => [l.id, l]));
  let applied = 0;
  for (const r of rows) { const l = links.get(r.linkId); if (l && (await applyInbox(l, r)) === "applied") applied++; }
  return applied;
}
export type { Prisma };
