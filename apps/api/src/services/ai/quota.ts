import { prisma } from "../../core/db";
import { HttpError } from "../../core/middleware";
import { cfg } from "../../core/settingsRegistry";

// حدود يومية زي مكتباتي (قرار أحمد): أدمن/معلم 50، طالب 20، والمؤسسة كلها 500. العدّاد في قاعدة البيانات
// (يستحمل إعادة التشغيل)، والحجز ذرّي قبل النداء، وبيتسترد لو النداء فشل.
const today = () => new Date().toISOString().slice(0, 10);

async function take(orgId: string, key: string, limit: number) {
  const day = today();
  await prisma.aiUsage.upsert({ where: { userId_day: { userId: key, day } }, update: {}, create: { orgId, userId: key, day, count: 0 } });
  const n = await prisma.$executeRaw`UPDATE ai_usage SET count = count + 1 WHERE "userId" = ${key} AND day = ${day} AND count < ${limit}`;
  return n > 0 ? { key, day } : null;
}
const give = (r: { key: string; day: string }) => prisma.$executeRaw`UPDATE ai_usage SET count = GREATEST(count - 1, 0) WHERE "userId" = ${r.key} AND day = ${r.day}`;

export async function takeAiQuota(orgId: string, userId: string, role: "student" | "staff") {
  const perUser = role === "student" ? await cfg("ai.dailyStudent") : await cfg("ai.dailyAdmin");
  const perOrg = await cfg("ai.dailySchool");
  const u = await take(orgId, userId, perUser);
  if (!u) throw new HttpError(429, "ai_limit_reached", `وصلت للحد اليومي للمساعد الذكي (${perUser} سؤالًا). جرّب غدًا.`, `You reached today's AI limit (${perUser} questions). Try tomorrow.`);
  const s = await take(orgId, `org:${orgId}`, perOrg);
  if (!s) { await give(u); throw new HttpError(429, "ai_school_limit_reached", "وصلت المؤسسة للحد اليومي للمساعد الذكي. جرّب غدًا.", "Your organization reached today's AI limit. Try tomorrow."); }
  return { release: async () => { await give(u); await give(s); } };
}
