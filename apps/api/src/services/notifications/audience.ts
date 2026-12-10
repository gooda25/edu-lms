import type { Request } from "express";
import { prisma } from "../../core/db";
import { HttpError, resolveSchoolId, scopeSchoolIds } from "../../core/middleware";

export type AudienceSpec = { to: "guardians" | "students" | "both" | "teachers"; sectionIds?: string[]; unitId?: string; schoolId?: string };

// مين يستلم: نفس قواعد الرؤية. المعلم لشعبه بس، والإدارة لنطاقها، وأي معرّف خارج النطاق = 403 (مش تجاهل صامت).
export async function resolveAudience(req: Request, spec: AudienceSpec) {
  const u = req.user!;
  const out = (code: string, ar: string, en: string, status = 403) => new HttpError(status, code, ar, en);
  const manager = u.permissions.has("student.manage");
  const scope = await scopeSchoolIds(req);
  let studentIds: string[] = [];
  let staffIds: string[] = [];
  let schoolId: string | null = null;

  if (spec.sectionIds?.length) {
    const ids = [...new Set(spec.sectionIds)];
    const sections = await prisma.section.findMany({ where: { id: { in: ids }, orgId: u.orgId }, include: { staff: true, parent: { include: { staff: true } } } });
    if (sections.length !== ids.length || sections.some((s) => !scope.includes(s.schoolId))) throw out("out_of_scope", "خارج نطاقك", "Out of scope");
    if (!manager && sections.some((s) => !s.staff.some((x) => x.userId === u.id) && !s.parent?.staff.some((x) => x.userId === u.id)))
      throw out("out_of_scope", "يمكنك مراسلة شعبك فقط", "You can only message your own sections");
    schoolId = sections[0]!.schoolId;
    const en = await prisma.enrollment.findMany({ where: { sectionId: { in: ids }, status: "active" }, select: { studentId: true } });
    // المحاضرة بتوصّل لطلاب سكاشنها كمان
    const children = await prisma.section.findMany({ where: { parentId: { in: ids } }, select: { id: true } });
    const childEn = children.length ? await prisma.enrollment.findMany({ where: { sectionId: { in: children.map((c) => c.id) }, status: "active" }, select: { studentId: true } }) : [];
    studentIds = [...new Set([...en, ...childEn].map((e) => e.studentId))];
    if (spec.to === "teachers") staffIds = [...new Set(sections.flatMap((s) => s.staff.map((x) => x.userId)))];
  } else {
    if (!manager) throw out("section_required", "حدّد الشعب المراد مراسلتها", "Specify the sections to message", 400);
    schoolId = await resolveSchoolId(req, spec.schoolId);
    if (spec.unitId) {
      if (!(await prisma.unit.findFirst({ where: { id: spec.unitId, orgId: u.orgId, schoolId } }))) throw out("out_of_scope", "خارج نطاقك", "Out of scope");
      studentIds = (await prisma.studentProfile.findMany({ where: { orgId: u.orgId, schoolId, unitId: spec.unitId, status: "active" }, select: { userId: true } })).map((s) => s.userId);
    } else studentIds = (await prisma.studentProfile.findMany({ where: { orgId: u.orgId, schoolId, status: "active" }, select: { userId: true } })).map((s) => s.userId);
    if (spec.to === "teachers") staffIds = (await prisma.user.findMany({ where: { orgId: u.orgId, kind: "teacher", OR: [{ schoolId }, { schoolId: null }] }, select: { id: true } })).map((x) => x.id);
  }

  let recipients: string[] = [];
  if (spec.to === "students" || spec.to === "both") recipients.push(...studentIds);
  if (spec.to === "guardians" || spec.to === "both") {
    const links = await prisma.guardianLink.findMany({ where: { studentId: { in: studentIds } }, select: { guardianId: true } });
    recipients.push(...links.map((l) => l.guardianId));
  }
  if (spec.to === "teachers") recipients.push(...staffIds);
  // ولي أمر لأخوات كتير بيستلم رسالة واحدة، والحسابات الموقوفة مبتستلمش
  const active = await prisma.user.findMany({ where: { orgId: u.orgId, id: { in: [...new Set(recipients)] }, status: "active" }, select: { id: true } });
  if (!active.length) throw out("empty_audience", "لا يوجد مستلمون", "No recipients", 400);
  return { recipients: active.map((a) => a.id), schoolId, studentCount: studentIds.length };
}

// مستلمي شعبة (طلابها وأولياء أمورهم) لإشعارات المحتوى (تكليف جديد، درجة). من غير فحص صلاحية: الاستدعاء بعد فحص الوصول.
export async function sectionRecipients(orgId: string, sectionId: string, to: "students" | "guardians" | "both", onlyStudentIds?: string[]) {
  const sec = await prisma.section.findUnique({ where: { id: sectionId }, include: { components: { select: { id: true } } } });
  if (!sec) return [];
  const en = await prisma.enrollment.findMany({ where: { orgId, sectionId: { in: [sectionId, ...sec.components.map((c) => c.id)] }, status: "active", ...(onlyStudentIds ? { studentId: { in: onlyStudentIds } } : {}) }, select: { studentId: true } });
  const students = [...new Set(en.map((e) => e.studentId))];
  const ids = new Set<string>();
  if (to !== "guardians") students.forEach((s) => ids.add(s));
  if (to !== "students") (await prisma.guardianLink.findMany({ where: { studentId: { in: students } }, select: { guardianId: true } })).forEach((g) => ids.add(g.guardianId));
  return (await prisma.user.findMany({ where: { orgId, id: { in: [...ids] }, status: "active" }, select: { id: true } })).map((u) => u.id);
}
