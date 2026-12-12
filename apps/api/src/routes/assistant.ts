import { Router } from "express";
import { z } from "zod";
import { prisma } from "../core/db";
import { authUser, HttpError, requirePermission, scopeSchoolIds } from "../core/middleware";
import { cfg } from "../core/settingsRegistry";
import { askAssistant, SUGGESTIONS } from "../services/ai/dataAssistant";
import { isLlmConfigured } from "../services/ai/llm";
import { NotConfigured } from "../services/ai/provider";
import { takeAiQuota } from "../services/ai/quota";

// مساعد الإدارة (نفس نسق مساعد مكتباتي): أسئلة عن بيانات المؤسسة بأرقام من قاعدة البيانات مش من النموذج.
export const assistantRouter = Router();
assistantRouter.use(authUser, requirePermission("student.manage"));
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);

async function gate(orgId: string) {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { aiAssistant: true } });
  if (!(await cfg("ai.enabled")) || !org?.aiAssistant) throw new HttpError(403, "ai_disabled", "المساعد الذكي غير مفعّل", "The AI assistant is not enabled");
}

assistantRouter.get("/status", wrap(async (req, res) => {
  const org = await prisma.organization.findUnique({ where: { id: req.user.orgId }, select: { aiAssistant: true } });
  res.json({ enabled: (await cfg("ai.enabled")) && !!org?.aiAssistant, configured: await isLlmConfigured() });
}));

assistantRouter.get("/suggestions", wrap(async (req, res) => {
  res.json({ items: SUGGESTIONS[req.user.locale === "en" ? "en" : "ar"] });
}));

assistantRouter.post("/ask", wrap(async (req, res) => {
  await gate(req.user.orgId);
  const b = z.object({ question: z.string().trim().min(2, "short").max(500) }).parse(req.body);
  const lang = req.user.locale === "en" ? "en" : "ar";
  const q = await takeAiQuota(req.user.orgId, req.user.id, "staff");
  try {
    const out = await askAssistant(b.question, req.user.orgId, await scopeSchoolIds(req), lang);
    // السؤال اللي ماتفهمش بيتسجّل من غير اسم المستخدم عشان نعرف نضيف أنواع جديدة
    if (out.intent === "unknown") await prisma.assistantUnknownQuestion.create({ data: { orgId: req.user.orgId, question: b.question.slice(0, 300) } });
    res.json(out);
  } catch (e) {
    await q.release();
    if (e instanceof NotConfigured) throw new HttpError(503, "ai_not_configured", "المساعد الذكي غير مهيّأ بعد", "The AI assistant is not configured yet");
    throw e;
  }
}));
