// إنشاء أول حساب مالك. الإيميل وكلمة المرور من متغيرات البيئة، مفيش حساب معروف في الكود.
import { prisma } from "../src/core/db";
import { hashPassword } from "../src/core/security";

const email = process.env.OWNER_EMAIL;
const password = process.env.OWNER_PASSWORD;
if (!email || !password || password.length < 12) {
  console.error("OWNER_EMAIL و OWNER_PASSWORD (12 حرف على الأقل) مطلوبين");
  process.exit(1);
}
await prisma.platformAdmin.upsert({
  where: { email: email.toLowerCase() },
  update: { passwordHash: await hashPassword(password) },
  create: { email: email.toLowerCase(), name: "Owner", passwordHash: await hashPassword(password) },
});
console.log("تم إنشاء/تحديث حساب المالك");
await prisma.$disconnect();
