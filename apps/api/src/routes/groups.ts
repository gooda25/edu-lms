import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError } from "../core/middleware";
import { courseAccess, isStaff, need } from "../services/courseAccess";

export const groupsRouter = Router();
groupsRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const nf = () => new HttpError(404, "not_found", "غير موجود", "Not found");

const body = z.object({ name: z.string().min(1).max(80), studentIds: z.array(z.string()).min(1).max(30) });

// الطلاب لازم يكونوا مسجّلين في الشعبة (أو شعبها الفرعية) وماعندهمش مجموعة تانية فيها
async function checkMembers(sectionId: string, studentIds: string[], exceptGroupId?: string) {
  const ids = [...new Set(studentIds)];
  const en = await prisma.enrollment.findMany({ where: { studentId: { in: ids }, status: "active", section: { OR: [{ id: sectionId }, { parentId: sectionId }] } }, select: { studentId: true } });
  if (new Set(en.map((e) => e.studentId)).size !== ids.length) throw new HttpError(400, "student_not_enrolled", "طالب غير مسجّل في الشعبة", "A student is not enrolled in this section");
  const taken = await prisma.groupMember.findFirst({ where: { sectionId, studentId: { in: ids }, ...(exceptGroupId ? { groupId: { not: exceptGroupId } } : {}) } });
  if (taken) throw new HttpError(409, "student_in_group", "طالب في مجموعة أخرى", "A student is already in another group");
  return ids;
}

// قايمة طلاب الشعبة (للمعلم) لتكوين المجموعات
groupsRouter.get("/:sectionId/roster", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  const en = await prisma.enrollment.findMany({ where: { status: "active", section: { OR: [{ id: ctx.section.id }, { parentId: ctx.section.id }] } }, include: { student: { select: { id: true, name: true } } } });
  const uniq = new Map(en.map((e) => [e.student.id, e.student]));
  res.json({ items: [...uniq.values()].sort((a, b) => a.name.localeCompare(b.name, "ar")) });
}));

groupsRouter.get("/:sectionId/groups", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId);
  const groups = await prisma.studentGroup.findMany({ where: { sectionId: ctx.section.id, orgId: req.user.orgId }, include: { members: true }, orderBy: { name: "asc" } });
  // الطالب يشوف مجموعته بس، وولي الأمر مجموعة أبنائه
  const visible = isStaff(ctx) ? groups : groups.filter((g) => g.members.some((m) => m.studentId === req.user.id || ctx.childIds.includes(m.studentId)));
  const names = new Map((await prisma.user.findMany({ where: { id: { in: visible.flatMap((g) => g.members.map((m) => m.studentId)) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  res.json({ items: visible.map((g) => ({ id: g.id, name: g.name, members: g.members.map((m) => ({ id: m.studentId, name: names.get(m.studentId) ?? "" })) })) });
}));

groupsRouter.post("/:sectionId/groups", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  const b = body.parse(req.body);
  if (await prisma.studentGroup.findFirst({ where: { sectionId: ctx.section.id, name: b.name } })) throw new HttpError(409, "group_name_taken", "اسم المجموعة مستخدم", "Group name already used");
  const ids = await checkMembers(ctx.section.id, b.studentIds);
  const g = await prisma.studentGroup.create({ data: { orgId: ctx.section.orgId, sectionId: ctx.section.id, name: b.name, members: { create: ids.map((studentId) => ({ sectionId: ctx.section.id, studentId })) } } });
  await audit(req, { action: "group.created", schoolId: ctx.section.schoolId, targetType: "StudentGroup", targetId: g.id });
  res.status(201).json({ id: g.id });
}));

async function groupOf(req: any, id: string) {
  const g = await prisma.studentGroup.findFirst({ where: { id, orgId: req.user.orgId } });
  if (!g) throw nf();
  const ctx = await courseAccess(req, g.sectionId); need(ctx, ["editor"], req);
  return { g, ctx };
}

groupsRouter.put("/groups/:id", wrap(async (req, res) => {
  const { g } = await groupOf(req, req.params.id);
  const b = body.parse(req.body);
  const ids = await checkMembers(g.sectionId, b.studentIds, g.id);
  await prisma.$transaction([
    prisma.studentGroup.update({ where: { id: g.id }, data: { name: b.name } }),
    prisma.groupMember.deleteMany({ where: { groupId: g.id } }),
    prisma.groupMember.createMany({ data: ids.map((studentId) => ({ groupId: g.id, sectionId: g.sectionId, studentId })) }),
  ]);
  res.json({ ok: true });
}));

groupsRouter.delete("/groups/:id", wrap(async (req, res) => {
  const { g } = await groupOf(req, req.params.id);
  await prisma.studentGroup.delete({ where: { id: g.id } });
  res.json({ ok: true });
}));
