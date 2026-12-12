import { Router } from "express";
import { z } from "zod";
import { prisma } from "../core/db";
import { authUser, HttpError } from "../core/middleware";

// اقتراح أو مشكلة من أي مستخدم لمالك المنصة. نص ونوع بس (من غير مرفقات)، وبحد في الساعة عشان مايتحوّلش لسبام.
export const feedbackRouter = Router();
feedbackRouter.use(authUser);
feedbackRouter.post("/feedback", async (req, res, next) => {
  try {
    const b = z.object({ kind: z.enum(["suggestion", "problem"]), message: z.string().trim().min(5).max(1500) }).parse(req.body);
    if ((await prisma.feedback.count({ where: { userId: req.user!.id, createdAt: { gt: new Date(Date.now() - 3600e3) } } })) >= 5) throw new HttpError(429, "feedback_rate_limited", "أرسلت ملاحظات كتير، حاول بعد ساعة", "Too many submissions, try again in an hour");
    await prisma.feedback.create({ data: { orgId: req.user!.orgId, userId: req.user!.id, kind: b.kind, message: b.message } });
    res.status(201).json({ ok: true });
  } catch (e) { next(e); }
});
