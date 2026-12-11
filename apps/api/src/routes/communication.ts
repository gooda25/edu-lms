import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError } from "../core/middleware";
import { listOf, paging } from "../core/paging";
import { getSetting } from "../core/settings";
import { courseAccess, isStaff, need, type CourseCtx } from "../services/courseAccess";
import { sectionRecipients } from "../services/notifications/audience";
import { notify } from "../services/notifications/engine";

const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const nf = () => new HttpError(404, "not_found", "غير موجود", "Not found");
const bad = (code: string, ar: string, en: string, status = 400) => new HttpError(status, code, ar, en);

// ---------- إعلانات المقرر (/api/courses/:sectionId/announcements) ----------
export const announcementsRouter = Router();
announcementsRouter.use(authUser);

announcementsRouter.get("/:sectionId/announcements", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId);
  const { take, skip } = paging(req, 30);
  // إعلان المقرر كله (على الشعبة الأم) بيظهر في سكاشنها كمان
  const where = { sectionId: { in: [ctx.section.id, ...(ctx.section.parentId ? [ctx.section.parentId] : [])] } };
  const [items, total] = await Promise.all([prisma.announcement.findMany({ where, orderBy: [{ pinned: "desc" }, { createdAt: "desc" }], take, skip }), prisma.announcement.count({ where })]);
  res.json(listOf(items.map((a) => ({ id: a.id, title: a.title, body: a.body, pinned: a.pinned, createdAt: a.createdAt, fromParent: a.sectionId !== ctx.section.id })), total));
}));

announcementsRouter.post("/:sectionId/announcements", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  const b = z.object({ title: z.string().min(2).max(150), body: z.string().min(2).max(5000), pinned: z.boolean().default(false), notify: z.boolean().default(true) }).parse(req.body);
  const a = await prisma.announcement.create({ data: { orgId: ctx.section.orgId, sectionId: ctx.section.id, title: b.title, body: b.body, pinned: b.pinned, authorId: req.user.id } });
  if (b.notify) {
    const to = await sectionRecipients(a.orgId, ctx.section.id, "both");
    if (to.length) await notify({ orgId: a.orgId, recipients: to, type: "announcement.sent", category: "announcement", title: b.title, body: b.body, data: { sectionId: ctx.section.id, announcementId: a.id } });
  }
  await audit(req, { action: "announcement.created", schoolId: ctx.section.schoolId, targetType: "Announcement", targetId: a.id });
  res.status(201).json({ id: a.id });
}));

announcementsRouter.delete("/announcements/:id", wrap(async (req, res) => {
  const a = await prisma.announcement.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!a) throw nf();
  need(await courseAccess(req, a.sectionId), ["editor"], req);
  await prisma.announcement.delete({ where: { id: a.id } });
  res.json({ ok: true });
}));

// ---------- الرسائل بضوابط ----------
// قاعدة واحدة: الاتصال دايمًا بين معلمي الشعبة من جهة، وطلابها أو أولياء أمورهم من الجهة التانية.
// طالب لطالب، وولي أمر لولي أمر، وطالب لولي أمر: ممنوع.
async function allowedRecipients(req: any, ctx: CourseCtx): Promise<Map<string, "staff" | "student" | "guardian">> {
  const out = new Map<string, "staff" | "student" | "guardian">();
  const secIds = [ctx.section.id, ...(ctx.section.parentId ? [ctx.section.parentId] : [])];
  const children = await prisma.section.findMany({ where: { parentId: ctx.section.id }, select: { id: true } });
  const staff = await prisma.sectionStaff.findMany({ where: { sectionId: { in: [...secIds, ...children.map((c) => c.id)] } }, select: { userId: true } });
  if (isStaff(ctx)) {
    // المعلم: طلاب شعبته وأولياء أمورهم. المعيد: طلاب سكشنه بس.
    let studentIds = (await prisma.enrollment.findMany({ where: { status: "active", section: { OR: [{ id: ctx.section.id }, { parentId: ctx.section.id }] } }, select: { studentId: true, sectionId: true } }));
    if (ctx.role === "grader") {
      const mine = new Set((await prisma.sectionStaff.findMany({ where: { userId: req.user.id }, select: { sectionId: true } })).map((s) => s.sectionId));
      studentIds = studentIds.filter((e) => mine.has(e.sectionId));
    }
    const ids = [...new Set(studentIds.map((e) => e.studentId))];
    ids.forEach((id) => out.set(id, "student"));
    (await prisma.guardianLink.findMany({ where: { studentId: { in: ids } }, select: { guardianId: true } })).forEach((g) => out.set(g.guardianId, "guardian"));
    staff.forEach((s) => out.set(s.userId, "staff")); // زملاء التدريس
    out.delete(req.user.id);
    return out;
  }
  const allow = await getSetting<boolean>(ctx.role === "student" ? "messaging.studentsCanInitiate" : "messaging.guardiansCanInitiate", true);
  if (!allow) return out;
  staff.forEach((s) => out.set(s.userId, "staff"));
  return out;
}

export const threadsRouter = Router(); // /api/courses/:sectionId/...
threadsRouter.use(authUser);
export const inboxRouter = Router(); // /api/threads
inboxRouter.use(authUser);

threadsRouter.get("/:sectionId/messageable", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId);
  const allowed = await allowedRecipients(req, ctx);
  const users = await prisma.user.findMany({ where: { id: { in: [...allowed.keys()] }, status: "active" }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  res.json(listOf(users.map((u) => ({ id: u.id, name: u.name, role: allowed.get(u.id) }))));
}));

threadsRouter.post("/:sectionId/threads", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId);
  const b = z.object({ subject: z.string().min(2).max(150), body: z.string().min(1).max(5000), recipientIds: z.array(z.string()).min(1).max(10) }).parse(req.body);
  const allowed = await allowedRecipients(req, ctx);
  const ids = [...new Set(b.recipientIds)];
  if (ids.some((id) => !allowed.has(id))) throw bad("recipient_not_allowed", "لا يمكنك مراسلة هذا المستخدم", "You cannot message this user", 403);
  const max = await getSetting<number>("messaging.maxPerHour", 30);
  const recent = await prisma.message.count({ where: { senderId: req.user.id, createdAt: { gt: new Date(Date.now() - 3600e3) } } });
  if (recent >= max) throw bad("message_rate_limited", "تجاوزت حد الرسائل في الساعة", "Hourly message limit reached", 429);
  const t = await prisma.messageThread.create({ data: { orgId: ctx.section.orgId, sectionId: ctx.section.id, subject: b.subject, createdBy: req.user.id, participants: { create: [req.user.id, ...ids].map((userId) => ({ userId, lastReadAt: userId === req.user.id ? new Date() : null })) }, messages: { create: { senderId: req.user.id, body: b.body } } } });
  // الإشعار بعنوان الرسالة بس (نص الرسالة مبيتبعتش بالبريد)
  await notify({ orgId: t.orgId, recipients: ids, type: "message.received", category: "academic", title: "رسالة جديدة", body: b.subject, data: { threadId: t.id } });
  res.status(201).json({ id: t.id });
}));

async function participantOf(req: any, id: string) {
  const t = await prisma.messageThread.findFirst({ where: { id, orgId: req.user.orgId, participants: { some: { userId: req.user.id } } }, include: { participants: true } });
  if (!t) throw nf();
  return t;
}

inboxRouter.get("/", wrap(async (req, res) => {
  const { take, skip } = paging(req, 30);
  const where = { orgId: req.user.orgId, participants: { some: { userId: req.user.id } } };
  const [rows, total] = await Promise.all([prisma.messageThread.findMany({ where, orderBy: { lastAt: "desc" }, take, skip, include: { participants: true, messages: { orderBy: { createdAt: "desc" }, take: 1 } } }), prisma.messageThread.count({ where })]);
  const names = new Map((await prisma.user.findMany({ where: { id: { in: rows.flatMap((r) => r.participants.map((p) => p.userId)) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  res.json(listOf(rows.map((t) => {
    const me = t.participants.find((p) => p.userId === req.user.id)!;
    return { id: t.id, subject: t.subject, sectionId: t.sectionId, lastAt: t.lastAt, unread: !!t.messages[0] && t.messages[0].senderId !== req.user.id && (!me.lastReadAt || me.lastReadAt < t.messages[0].createdAt), participants: t.participants.map((p) => ({ id: p.userId, name: names.get(p.userId) })), last: t.messages[0] ? { senderId: t.messages[0].senderId, preview: t.messages[0].body.slice(0, 80), at: t.messages[0].createdAt } : null };
  }), total));
}));

inboxRouter.get("/:id", wrap(async (req, res) => {
  const t = await participantOf(req, req.params.id);
  const msgs = await prisma.message.findMany({ where: { threadId: t.id }, orderBy: { createdAt: "asc" }, take: 500 });
  const names = new Map((await prisma.user.findMany({ where: { id: { in: t.participants.map((p) => p.userId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  await prisma.threadParticipant.update({ where: { threadId_userId: { threadId: t.id, userId: req.user.id } }, data: { lastReadAt: new Date() } });
  res.json({ id: t.id, subject: t.subject, participants: t.participants.map((p) => ({ id: p.userId, name: names.get(p.userId) })), messages: msgs.map((m) => ({ id: m.id, senderId: m.senderId, sender: names.get(m.senderId), body: m.body, createdAt: m.createdAt })) });
}));

inboxRouter.post("/:id/messages", wrap(async (req, res) => {
  const t = await participantOf(req, req.params.id);
  const b = z.object({ body: z.string().min(1).max(5000) }).parse(req.body);
  const max = await getSetting<number>("messaging.maxPerHour", 30);
  if ((await prisma.message.count({ where: { senderId: req.user.id, createdAt: { gt: new Date(Date.now() - 3600e3) } } })) >= max) throw bad("message_rate_limited", "تجاوزت حد الرسائل في الساعة", "Hourly message limit reached", 429);
  // الحساب الموقوف أو اللي خرج من الشعبة مبيكتبش
  const m = await prisma.$transaction(async (tx) => {
    const msg = await tx.message.create({ data: { threadId: t.id, senderId: req.user.id, body: b.body } });
    await tx.messageThread.update({ where: { id: t.id }, data: { lastAt: msg.createdAt } });
    await tx.threadParticipant.update({ where: { threadId_userId: { threadId: t.id, userId: req.user.id } }, data: { lastReadAt: msg.createdAt } });
    return msg;
  });
  await notify({ orgId: t.orgId, recipients: t.participants.map((p) => p.userId).filter((id) => id !== req.user.id), type: "message.received", category: "academic", title: "رسالة جديدة", body: t.subject, data: { threadId: t.id } });
  res.status(201).json({ id: m.id });
}));

// ---------- التقويم: المواعيد القادمة (تكليفات وفتح وإغلاق اختبارات) ----------
export const calendarRouter = Router();
calendarRouter.use(authUser);
calendarRouter.get("/calendar", wrap(async (req, res) => {
  const u = req.user;
  const from = req.query.from ? new Date(String(req.query.from)) : new Date();
  const days = Math.min(120, Math.max(1, Number(req.query.days) || 30));
  const to = new Date(from.getTime() + days * 864e5);
  if (isNaN(+from)) throw bad("invalid_date", "تاريخ غير صالح", "Invalid date");
  // الشعب اللي المستخدم يشوفها، ومين الطالب المعني (لولي الأمر)
  let sections: { id: string; studentId?: string }[] = [];
  if (u.kind === "student") sections = (await prisma.enrollment.findMany({ where: { studentId: u.id, status: "active" }, select: { sectionId: true, section: { select: { parentId: true } } } })).flatMap((e) => [{ id: e.sectionId }, ...(e.section.parentId ? [{ id: e.section.parentId }] : [])]);
  else if (u.kind === "guardian") {
    const ok = new Set((await prisma.consent.findMany({ where: { guardianId: u.id, kind: "data_processing", withdrawnAt: null }, select: { studentId: true } })).map((c) => c.studentId));
    const links = await prisma.guardianLink.findMany({ where: { guardianId: u.id, studentId: { in: [...ok] } }, select: { studentId: true } });
    sections = (await prisma.enrollment.findMany({ where: { studentId: { in: links.map((l) => l.studentId) }, status: "active" }, select: { studentId: true, sectionId: true, section: { select: { parentId: true } } } })).flatMap((e) => [{ id: e.sectionId, studentId: e.studentId }, ...(e.section.parentId ? [{ id: e.section.parentId, studentId: e.studentId }] : [])]);
  } else sections = (await prisma.section.findMany({ where: { orgId: u.orgId, OR: [{ staff: { some: { userId: u.id } } }, { parent: { staff: { some: { userId: u.id } } } }] }, select: { id: true } }));
  const ids = [...new Set(sections.map((s) => s.id))];
  const info = new Map((await prisma.section.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, course: { select: { name: true } } } })).map((s) => [s.id, s]));
  const pub = u.kind === "student" || u.kind === "guardian" ? { publishedAt: { not: null } } : {};
  const [as, qs] = await Promise.all([
    prisma.assignment.findMany({ where: { sectionId: { in: ids }, dueAt: { gte: from, lte: to }, ...pub }, select: { id: true, sectionId: true, title: true, dueAt: true } }),
    prisma.quiz.findMany({ where: { sectionId: { in: ids }, ...pub, OR: [{ opensAt: { gte: from, lte: to } }, { closesAt: { gte: from, lte: to } }] }, select: { id: true, sectionId: true, title: true, opensAt: true, closesAt: true } }),
  ]);
  const items: { type: string; at: Date; title: string; sectionId: string; section: string; course: string; refId: string; studentId?: string }[] = [];
  const kids = (sid: string) => (u.kind === "guardian" ? [...new Set(sections.filter((s) => s.id === sid).map((s) => s.studentId))] : [undefined]);
  for (const a of as) for (const studentId of kids(a.sectionId)) items.push({ type: "assignment_due", at: a.dueAt!, title: a.title, sectionId: a.sectionId, section: info.get(a.sectionId)!.name, course: info.get(a.sectionId)!.course.name, refId: a.id, studentId });
  for (const q of qs) for (const studentId of kids(q.sectionId)) {
    if (q.opensAt && q.opensAt >= from && q.opensAt <= to) items.push({ type: "quiz_opens", at: q.opensAt, title: q.title, sectionId: q.sectionId, section: info.get(q.sectionId)!.name, course: info.get(q.sectionId)!.course.name, refId: q.id, studentId });
    if (q.closesAt && q.closesAt >= from && q.closesAt <= to) items.push({ type: "quiz_closes", at: q.closesAt, title: q.title, sectionId: q.sectionId, section: info.get(q.sectionId)!.name, course: info.get(q.sectionId)!.course.name, refId: q.id, studentId });
  }
  items.sort((a, b) => +a.at - +b.at);
  res.json(listOf(items.map((i) => ({ ...i, studentId: i.studentId })), items.length));
}));

// ---------- الساعات المكتبية ----------
// المعلم أو المعيد بيضيف ساعاته هو، وكل اللي ليهم وصول للمقرر بيشوفوها
export const officeHoursRouter = Router();
officeHoursRouter.use(authUser);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
officeHoursRouter.get("/:sectionId/office-hours", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId);
  const rows = await prisma.officeHour.findMany({ where: { sectionId: { in: [ctx.section.id, ...(ctx.section.parentId ? [ctx.section.parentId] : [])] } }, orderBy: [{ weekday: "asc" }, { startTime: "asc" }] });
  const names = new Map((await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.staffId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  res.json(listOf(rows.map((r) => ({ id: r.id, staff: names.get(r.staffId) ?? "", staffId: r.staffId, weekday: r.weekday, startTime: r.startTime, endTime: r.endTime, location: r.location }))));
}));
officeHoursRouter.post("/:sectionId/office-hours", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor", "grader"], req);
  const b = z.object({ weekday: z.number().int().min(0).max(6), startTime: hhmm, endTime: hhmm, location: z.string().trim().max(120).optional() }).parse(req.body);
  if (b.endTime <= b.startTime) throw new HttpError(400, "invalid_time", "وقت النهاية لازم يكون بعد البداية", "End must be after start");
  const r = await prisma.officeHour.create({ data: { orgId: ctx.section.orgId, sectionId: ctx.section.id, staffId: req.user.id, weekday: b.weekday, startTime: b.startTime, endTime: b.endTime, location: b.location || null } });
  res.status(201).json({ id: r.id });
}));
officeHoursRouter.delete("/office-hours/:id", wrap(async (req, res) => {
  const r = await prisma.officeHour.findFirst({ where: { id: req.params.id, orgId: req.user.orgId } });
  if (!r) throw nf();
  const ctx = await courseAccess(req, r.sectionId); need(ctx, ["editor", "grader"], req);
  if (r.staffId !== req.user.id && ctx.role !== "editor") throw new HttpError(403, "permission_denied", "ليس لديك صلاحية", "Permission denied");
  await prisma.officeHour.delete({ where: { id: r.id } });
  res.json({ ok: true });
}));
