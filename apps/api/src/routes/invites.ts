import { Router } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, canManageAccount, HttpError, requirePermission } from "../core/middleware";
import { randomToken, sha256 } from "../core/security";
import { getSetting } from "../core/settings";
import { nudge, notify } from "../services/notifications/engine";
import { renderTemplate } from "../services/notifications/templates";

// رابط دعوة لأول دخول: المستخدم يحط كلمة سره بنفسه بدل كلمة مؤقتة بتتبعت على ورقة أو واتساب.
// بنستخدم نفس جدول وصفحة استعادة كلمة المرور، بس بمدة أطول من إعدادات المنصة (auth.inviteDays).
export const invitesRouter = Router();
invitesRouter.use(authUser, requirePermission("user.manage"));
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);

async function makeInvite(req: any, userId: string, send: boolean) {
  const u = await prisma.user.findFirst({ where: { id: userId, orgId: req.user.orgId, status: "active" } });
  if (!u || !(await canManageAccount(req, u.id))) return null;
  const days = Math.min(30, Math.max(1, await getSetting<number>("auth.inviteDays", 7)));
  const token = randomToken();
  const expiresAt = new Date(Date.now() + days * 864e5);
  // الدعوة الجديدة بتلغي أي رابط قديم لسه ما اتستخدمش
  await prisma.$transaction([
    prisma.passwordReset.updateMany({ where: { userId: u.id, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.passwordReset.create({ data: { userId: u.id, tokenHash: sha256(token), expiresAt } }),
  ]);
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: u.orgId }, select: { code: true } });
  const link = `${process.env.APP_URL ?? "http://localhost:3000"}/reset-password?org=${org.code}&token=${token}`;
  if (send) {
    const msg = renderTemplate("account.invite", { link, days }, u.locale as "ar" | "en");
    await notify({ orgId: u.orgId, recipients: [u.id], type: "account.invite", category: msg.category, title: msg.title, body: msg.body, inApp: msg.inApp, channels: ["email"] });
    nudge();
  }
  await audit(req, { action: "user.invited", schoolId: u.schoolId, targetType: "User", targetId: u.id, meta: { sent: send } });
  return { id: u.id, name: u.name, email: u.email, link, expiresAt };
}

invitesRouter.post("/users/:id/invite", wrap(async (req, res) => {
  const b = z.object({ send: z.boolean().default(false) }).parse(req.body ?? {});
  const r = await makeInvite(req, req.params.id, b.send);
  if (!r) throw new HttpError(404, "not_found", "غير موجود", "Not found");
  res.json(r);
}));

// دفعة (لحد 200): بتتخطى اللي برّه النطاق أو الموقوف، وبترجّع العدد المتخطّى
invitesRouter.post("/invites", wrap(async (req, res) => {
  const b = z.object({ userIds: z.array(z.string()).min(1).max(200), send: z.boolean().default(false) }).parse(req.body);
  const items = [];
  let skipped = 0;
  for (const id of new Set(b.userIds)) { const r = await makeInvite(req, id, b.send); if (r) items.push(r); else skipped++; }
  res.json({ items, skipped });
}));
