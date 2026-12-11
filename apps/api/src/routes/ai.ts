import { Router } from "express";
import { z } from "zod";
import { prisma } from "../core/db";
import { authUser, HttpError } from "../core/middleware";
import { cfg } from "../core/settingsRegistry";
import { courseAccess, need } from "../services/courseAccess";
import { getAiProvider, NotConfigured } from "../services/ai/provider";

export const aiRouter = Router();
aiRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const bad = (code: string, ar: string, en: string, status = 400) => new HttpError(status, code, ar, en);
const MAX_CONTEXT_CHARS = 24_000;

async function gate(req: any, orgId: string) {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { aiAssistant: true } });
  if (!(await cfg("ai.enabled")) || !org?.aiAssistant) throw bad("ai_disabled", "المساعد الذكي غير مفعّل", "The AI assistant is not enabled", 403);
}

// سقف يومي لكل مستخدم: الزيادة بتتحجز قبل النداء عشان الطلبات المتزامنة متتخطّاش السقف
async function takeQuota(orgId: string, userId: string, limit: number) {
  const day = new Date().toISOString().slice(0, 10);
  await prisma.aiUsage.upsert({ where: { userId_day: { userId, day } }, update: {}, create: { orgId, userId, day, count: 0 } });
  const r = await prisma.$executeRaw`UPDATE ai_usage SET count = count + 1 WHERE "userId" = ${userId} AND day = ${day} AND count < ${limit}`;
  if (!r) throw bad("ai_limit_reached", "وصلت للحد اليومي للمساعد الذكي", "Daily AI limit reached", 429);
  return { day, release: () => prisma.$executeRaw`UPDATE ai_usage SET count = GREATEST(count - 1, 0) WHERE "userId" = ${userId} AND day = ${day}` };
}

// نص دروس الشعبة المنشورة فقط: ده المصدر الوحيد اللي المساعد يجاوب منه
async function courseText(sectionId: string, lessonId?: string) {
  const ls = await prisma.lesson.findMany({ where: { sectionId, kind: "text", publishedAt: { lte: new Date() }, body: { not: null }, ...(lessonId ? { id: lessonId } : {}) }, orderBy: [{ moduleId: "asc" }, { position: "asc" }] });
  return ls.map((l) => `## ${l.title}\n${l.body}`).join("\n\n").slice(0, MAX_CONTEXT_CHARS);
}

async function ask(model: string, system: string, user: string, maxTokens: number) {
  try { return await getAiProvider().complete({ model, system, user, maxTokens }); }
  catch (e) {
    if (e instanceof NotConfigured) throw bad("ai_not_configured", "المساعد الذكي غير مهيّأ بعد", "The AI assistant is not configured yet", 503);
    console.error("ai: provider error", (e as Error).message);
    throw bad("ai_unavailable", "تعذّر الوصول للمساعد الذكي الآن", "The AI assistant is unavailable right now", 502);
  }
}

// مسودة أسئلة اختيار من متعدد من نص الدروس. بترجع مسودة بس: المعلم يراجع ويضيفها بنفسه.
aiRouter.post("/:sectionId/ai/quiz-draft", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["editor"], req);
  await gate(req, ctx.section.orgId);
  const b = z.object({ count: z.number().int().min(1).max(10).default(5), lessonId: z.string().optional(), topic: z.string().max(200).optional() }).parse(req.body ?? {});
  const text = await courseText(ctx.section.id, b.lessonId);
  if (!text) throw bad("no_course_text", "لا يوجد نص دروس منشور لتوليد الأسئلة منه", "No published lesson text to draft from", 409);
  const q = await takeQuota(ctx.section.orgId, req.user.id, await cfg("ai.dailyTeacherLimit"));
  let raw: string;
  try {
    raw = await ask(await cfg("ai.model"), "أنت مساعد لمعلم. ولّد أسئلة اختيار من متعدد من النص المرفق فقط ولا تضف معلومات من خارجه. أجب بصيغة JSON فقط: مصفوفة عناصرها {\"text\":string,\"options\":[string,string,string,string],\"correctIndex\":number}. اكتب بنفس لغة النص.", `${b.topic ? `الموضوع: ${b.topic}\n` : ""}عدد الأسئلة: ${b.count}\n\n${text}`, 2000);
  } catch (e) { await q.release(); throw e; }
  // الرد لازم JSON بالشكل المتوقع، وإلا نرفضه بدل ما نعرض كلام غريب للمعلم
  const parsed = z.array(z.object({ text: z.string().min(1).max(1000), options: z.array(z.string().min(1).max(300)).min(2).max(6), correctIndex: z.number().int().min(0) })).safeParse((() => { try { return JSON.parse(raw.slice(raw.indexOf("["), raw.lastIndexOf("]") + 1)); } catch { return null; } })());
  if (!parsed.success) throw bad("ai_bad_output", "لم يتمكن المساعد من توليد أسئلة صالحة، حاول مرة أخرى", "The assistant could not produce valid questions, try again", 502);
  res.json({ drafts: parsed.data.filter((d) => d.correctIndex < d.options.length).slice(0, b.count), note: "draft_only" });
}));

// سؤال الطالب: من نص دروس شعبته فقط. ممنوع أثناء محاولة اختبار شغالة، ومتبعتش بيانات الطالب الشخصية للمزوّد.
aiRouter.post("/:sectionId/ai/ask", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId); need(ctx, ["student"], req);
  await gate(req, ctx.section.orgId);
  const b = z.object({ question: z.string().min(2).max(1000) }).parse(req.body);
  const live = await prisma.quizAttempt.findFirst({ where: { studentId: req.user.id, status: "in_progress", quiz: { sectionId: ctx.section.id } } });
  if (live) throw bad("ai_blocked_during_quiz", "المساعد غير متاح أثناء الاختبار", "The assistant is unavailable during a quiz", 409);
  const text = await courseText(ctx.section.id);
  if (!text) throw bad("no_course_text", "لا يوجد محتوى منشور للإجابة منه", "No published content to answer from", 409);
  const q = await takeQuota(ctx.section.orgId, req.user.id, await cfg("ai.dailyStudentLimit"));
  let answer: string;
  try {
    answer = await ask(await cfg("ai.model"), "أنت مساعد دراسة لطالب. أجب فقط من نص المقرر المرفق. لا تحل الواجبات أو الاختبارات ولا تعطِ إجابات نهائية لها، بل اشرح المفهوم ووجّه الطالب. إن لم تجد الإجابة في النص فقل ذلك. اكتب بلغة سؤال الطالب.", `نص المقرر:\n${text}\n\nسؤال الطالب: ${b.question}`, 800);
  } catch (e) { await q.release(); throw e; }
  res.json({ answer });
}));

aiRouter.get("/:sectionId/ai/status", wrap(async (req, res) => {
  const ctx = await courseAccess(req, req.params.sectionId);
  const org = await prisma.organization.findUnique({ where: { id: ctx.section.orgId }, select: { aiAssistant: true } });
  const on = (await cfg("ai.enabled")) && !!org?.aiAssistant;
  res.json({ enabled: on });
}));
