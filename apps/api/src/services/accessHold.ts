import { prisma } from "../core/db";
import { HttpError } from "../core/middleware";

// إيقاف الطالب إداريًا (من SMS): بيمنع الدخول والتسليم والاختبارات من غير ما نغيّر أي بيانات أو حالة حساب،
// فالفك بيرجّع كل حاجة فورًا. المنع بيتحسب عند كل طلب. المؤسسة بتقرر تستقبل الإيقاف ولا لا (مقفول افتراضيًا).
export const accessHeld = () => new HttpError(403, "access_held", "حسابك موقوف إداريًا. تواصل مع إدارة المدرسة.", "Your account is on an administrative hold. Please contact the school administration.");

export async function isHeld(orgId: string, studentId: string, honor?: boolean): Promise<boolean> {
  const on = honor ?? (await prisma.organization.findUnique({ where: { id: orgId }, select: { honorAccessHolds: true } }))?.honorAccessHolds;
  if (!on) return false;
  return !!(await prisma.accessHold.findFirst({ where: { orgId, studentId, status: "active" }, select: { id: true } }));
}

export async function assertNotHeld(u: { id: string; orgId: string; kind: string }, honor?: boolean) {
  if (u.kind === "student" && (await isHeld(u.orgId, u.id, honor))) throw accessHeld();
}
