// بيانات تطوير بحسابات معروفة: بيرفض الشغل على الإنتاج
import { prisma } from "../src/core/db";

if (process.env.NODE_ENV === "production" || process.env.ALLOW_SEED !== "1") {
  console.error("ممنوع: الـseed للتطوير فقط (ALLOW_SEED=1 ومش production)");
  process.exit(1);
}
console.log("seed-dev: مفيش بيانات تجريبية لسه (هتتضاف مع المرحلة 1)");
await prisma.$disconnect();
