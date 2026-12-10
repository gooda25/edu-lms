import { prisma } from "./db";

// إعدادات المنصة من جدول platform_settings (القيم من لوحة المالك). الافتراضي هنا بس لو الإعداد مش موجود.
export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await prisma.platformSetting.findUnique({ where: { key } });
  return row ? (row.value as T) : fallback;
}
