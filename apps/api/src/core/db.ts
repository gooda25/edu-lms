import { PrismaClient } from "@prisma/client";

// الأعمدة السرية خارج أي استعلام إلا لو اتطلبت بالاسم (omit عام)
export const prisma = new PrismaClient({
  omit: {
    user: { passwordHash: true, totpSecret: true },
    platformAdmin: { passwordHash: true, totpSecret: true },
  },
});
