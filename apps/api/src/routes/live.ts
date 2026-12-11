import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError } from "../core/middleware";
import { courseAccess, isStaff, need } from "../services/courseAccess";
import { emitLiveAttendance } from "../services/integration/events";
import { sectionRecipients } from "../services/notifications/audience";
import { notify } from "../services/notifications/engine";

export const liveRouter = Router();
liveRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const nf = () => new HttpError(404, "not_found", "غير موجود", "Not found");
const bad = (code: string, ar: string, en: string, status = 400) => new HttpError(status, code, ar, en);

// روابط من الداتا: http/https بس (CLAUDE.md). مفيش جلب من السيرفر فمفيش SSRF هنا.
const url = z.string().url().max(500).refine((u) => /^https?:\/\//i.test(u), "http_only");
const body = z.object({ title: z.string().min(2).max(200), startsAt: z.string().datetime(), endsAt: z.string().datetime(), joinUrl: url });

liveRouter.post("/:sectionId/live", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  const b = body.parse(req.body);
  if (new Date(b.endsAt) <= new Date(b.startsAt)) throw bad("invalid_window", "وقت النهاية قبل البداية", "End is before start");
  const s = await prisma.liveSession.create({ data: { orgId: ctx.section.orgId, sectionId: ctx.section.id, title: b.title, startsAt: new Date(b.startsAt), endsAt: new Date(b.endsAt), joinUrl: b.joinUrl, createdBy: req.user.id } });
  const to = await sectionRecipients(ctx.section.orgId, ctx.section.id, "both");
  if (to.length) await notify({ orgId: ctx.section.orgId, recipients: to, type: "live.scheduled", category: "academic", title: "حصة مباشرة جديدة", body: `${b.title} (${b.startsAt.slice(0, 16).replace("T", " ")})`, data: { sectionId: ctx.section.id } });
  await audit(req, { action: "live_session.created", schoolId: ctx.section.schoolId, targetType: "LiveSession", targetId: s.id });
  res.status(201).json({ id: s.id });
}));

liveRouter.get("/:sectionId/live", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId);
  const list = await prisma.liveSession.findMany({ where: { sectionId: ctx.section.id, status: { not: "cancelled" } }, orderBy: { startsAt: "desc" }, include: { _count: { select: { attendance: true } } } });
  // رابط الدخول للطالب بيجي من /join عشان الحضور يتسجّل. ولي الأمر بيشوف الموعد بس.
  res.json({ items: list.map((s) => ({ id: s.id, title: s.title, startsAt: s.startsAt, endsAt: s.endsAt, status: s.status, recordingUrl: s.recordingUrl, ...(isStaff(ctx) ? { joinUrl: s.joinUrl, joined: s._count.attendance } : {}) })) });
}));

async function sessionOf(req: any, id: string, roles: ("editor" | "student")[]) {
  const s = await prisma.liveSession.findFirst({ where: { id, orgId: req.user.orgId } });
  if (!s) throw nf();
  const ctx = await courseAccess(req, s.sectionId); need(ctx, roles, req);
  return { s, ctx };
}

// الطالب بيدخل من هنا: بيتسجّل حضوره ويرجعله الرابط. مفتوح قبل الموعد بـ15 دقيقة لحد نهايته.
liveRouter.post("/live/:id/join", wrap(async (req, res) => {
  const { s } = await sessionOf(req, req.params.id, ["student"]);
  const now = Date.now();
  if (s.status !== "scheduled") throw bad("session_closed", "الحصة منتهية", "The session has ended", 409);
  if (now < s.startsAt.getTime() - 15 * 60_000) throw bad("session_not_open", "الحصة لم تفتح بعد", "The session is not open yet", 409);
  if (now > s.endsAt.getTime()) throw bad("session_closed", "الحصة منتهية", "The session has ended", 409);
  await prisma.liveAttendance.upsert({ where: { sessionId_studentId: { sessionId: s.id, studentId: req.user.id } }, update: {}, create: { sessionId: s.id, studentId: req.user.id } });
  res.json({ joinUrl: s.joinUrl });
}));

// إنهاء الحصة وتثبيت الحضور: اللي دخل حاضر، وباقي المسجّلين غائب. بيتبعت لـSMS كإشارة لو فيه ربط.
liveRouter.post("/live/:id/finalize", wrap(async (req, res) => {
  const { s, ctx } = await sessionOf(req, req.params.id, ["editor"]);
  const b = z.object({ recordingUrl: url.nullable().optional() }).parse(req.body ?? {});
  if (s.status !== "scheduled") throw bad("session_closed", "الحصة منتهية بالفعل", "Already ended", 409);
  const claimed = await prisma.liveSession.updateMany({ where: { id: s.id, status: "scheduled" }, data: { status: "ended", ...(b.recordingUrl !== undefined ? { recordingUrl: b.recordingUrl } : {}) } });
  if (!claimed.count) throw bad("session_closed", "الحصة منتهية بالفعل", "Already ended", 409);
  const en = await prisma.enrollment.findMany({ where: { status: "active", section: { OR: [{ id: ctx.section.id }, { parentId: ctx.section.id }] } }, select: { studentId: true } });
  const joined = new Map((await prisma.liveAttendance.findMany({ where: { sessionId: s.id } })).map((a) => [a.studentId, a.joinedAt]));
  const rows = [...new Set(en.map((e) => e.studentId))].map((studentId) => ({ studentId, present: joined.has(studentId), joinedAt: joined.get(studentId) ?? null }));
  const sent = await emitLiveAttendance(ctx.section.orgId, ctx.section, s, rows);
  await audit(req, { action: "live_session.finalized", schoolId: ctx.section.schoolId, targetType: "LiveSession", targetId: s.id, meta: { present: rows.filter((r) => r.present).length, total: rows.length } });
  res.json({ ok: true, present: rows.filter((r) => r.present).length, total: rows.length, sentToSms: sent });
}));

liveRouter.delete("/live/:id", wrap(async (req, res) => {
  const { s } = await sessionOf(req, req.params.id, ["editor"]);
  await prisma.liveSession.update({ where: { id: s.id }, data: { status: "cancelled" } });
  res.json({ ok: true });
}));

// سجل الحضور للمعلم
liveRouter.get("/live/:id/attendance", wrap(async (req, res) => {
  const { s } = await sessionOf(req, req.params.id, ["editor"]);
  const rows = await prisma.liveAttendance.findMany({ where: { sessionId: s.id } });
  const names = new Map((await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.studentId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  res.json({ items: rows.map((r) => ({ student: { id: r.studentId, name: names.get(r.studentId) ?? "" }, joinedAt: r.joinedAt })) });
}));
