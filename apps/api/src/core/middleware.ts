import type { NextFunction, Request, Response } from "express";
import { pickLocale, t, type Permission } from "@lms/shared";
import { prisma } from "./db";
import { OWNER_COOKIE } from "./config";
import { verifyAccess } from "./security";

export type AuthUser = {
  id: string;
  orgId: string;
  schoolId: string | null;
  permissions: Set<string>;
  locale: "ar" | "en";
  mustChangePw: boolean;
  kind: string;
};

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthUser;
    owner?: { id: string };
    rawBody?: string;
    serviceToken?: { id: string; scopes: string[] };
    locale: "ar" | "en";
  }
}

// الخطأ بالشكل الموحد: { error: { code, ar, en } } وكود HTTP الصح (NAMING.md قسم 3)
export class HttpError extends Error {
  constructor(public status: number, public code: string, public ar: string, public en: string) { super(en); }
}

export function localeMw(req: Request, _res: Response, next: NextFunction) {
  req.locale = pickLocale(req.header("accept-language"));
  next();
}

function bearer(req: Request): string | null {
  const h = req.header("authorization");
  return h?.startsWith("Bearer ") ? h.slice(7) : null;
}

// الكوكي بيتبعت أوتوماتيك من المتصفح، فأي طلب بيغيّر حاجة بالكوكي لازم معاه ترويسة مخصوصة (حماية CSRF فوق SameSite=Strict)
export function requireCsrfHeader(req: Request) {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.header("x-requested-with") !== "lms")
    throw new HttpError(403, "csrf_check_failed", "طلب غير صالح", "Invalid request");
}

export async function authUser(req: Request, _res: Response, next: NextFunction) {
  try {
    const tok = bearer(req);
    if (!tok) throw new HttpError(401, "unauthorized", "غير مصرّح", "Unauthorized");
    let claims;
    try { claims = verifyAccess(tok); } catch { throw new HttpError(401, "invalid_session", "جلسة غير صالحة", "Invalid session"); }
    if (claims.kind !== "user") throw new HttpError(403, "forbidden", "غير مسموح", "Forbidden");
    const u = await prisma.user.findUnique({
      where: { id: claims.sub },
      include: { roles: { include: { role: true } }, org: true },
    });
    if (!u || u.status !== "active" || u.org.status !== "active")
      throw new HttpError(401, "account_disabled", "الحساب غير مفعّل", "Account disabled");
    // طالب موقوف إداريًا (لو المؤسسة بتستقبل الإيقاف): كل الطلبات ممنوعة والبيانات محفوظة
    if (u.kind === "student" && u.org.honorAccessHolds && (await prisma.accessHold.findFirst({ where: { orgId: u.orgId, studentId: u.id, status: "active" }, select: { id: true } })))
      throw new HttpError(403, "access_held", "حسابك موقوف إداريًا. تواصل مع إدارة المدرسة.", "Your account is on an administrative hold. Please contact the school administration.");
    const permissions = new Set(u.roles.flatMap((r) => r.role.permissions));
    req.user = { id: u.id, orgId: u.orgId, schoolId: u.schoolId, permissions, locale: u.locale as "ar" | "en", mustChangePw: u.mustChangePw, kind: u.kind };
    // كلمة المرور المؤقتة: مفيش غير تغييرها (ومعرفة الحالة) لحد ما تتغيّر
    const allowed = ["/api/auth/me", "/api/auth/change-password"];
    if (u.mustChangePw && !allowed.includes(req.originalUrl.split("?")[0]!))
      throw new HttpError(403, "password_change_required", "يجب تغيير كلمة المرور أولًا", "Password change required");
    next();
  } catch (e) { next(e); }
}

export const authOwner = ownerAuth("owner");
// مرحلة إعداد 2FA الإجباري: توكن محدود يفتح مسارات الإعداد بس
export const authOwnerSetup = ownerAuth("owner_setup");

function ownerAuth(kind: "owner" | "owner_setup") {
  return async (req: Request, _res: Response, next: NextFunction) => {
  try {
    let tok = bearer(req);
    if (!tok && kind === "owner") {
      tok = (req.cookies?.[OWNER_COOKIE] as string | undefined) ?? null;
      if (tok) requireCsrfHeader(req);
    }
    if (!tok) throw new HttpError(401, "unauthorized", "غير مصرّح", "Unauthorized");
    let claims;
    try { claims = verifyAccess(tok); } catch { throw new HttpError(401, "invalid_session", "جلسة غير صالحة", "Invalid session"); }
    if (claims.kind !== kind) throw new HttpError(403, "forbidden", "غير مسموح", "Forbidden");
    const a = await prisma.platformAdmin.findUnique({ where: { id: claims.sub } });
    if (!a) throw new HttpError(401, "unauthorized", "غير مصرّح", "Unauthorized");
    // «خروج من كل الأجهزة»: توكن اتصدر قبل آخر خروج جماعي مرفوض
    const iat = (claims as unknown as { iat?: number }).iat;
    if (a.sessionsValidAfter && (!iat || iat < Math.floor(a.sessionsValidAfter.getTime() / 1000))) throw new HttpError(401, "invalid_session", "جلسة غير صالحة", "Invalid session");
    req.owner = { id: a.id };
    next();
  } catch (e) { next(e); }
  };
}

export const requirePermission = (p: Permission) => (req: Request, _res: Response, next: NextFunction) =>
  req.user?.permissions.has(p) ? next() : next(new HttpError(403, "permission_denied", "ليس لديك صلاحية", "Permission denied"));

// ترخيص: الميزة لازم تكون في رخصة المؤسسة وغير منتهية
export const requireFeature = (f: string) => async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const lic = await prisma.license.findUnique({ where: { orgId: req.user!.orgId } });
    const ok = lic && lic.features.includes(f) && (!lic.expiresAt || lic.expiresAt > new Date());
    next(ok ? undefined : new HttpError(402, "license_feature_unavailable", "الميزة غير متاحة في باقتك", "Feature not in your plan"));
  } catch (e) { next(e); }
};

// نطاق المستخدم: fail closed. فرع واحد، أو كل فروع المؤسسة لو مستخدم مؤسسة.
export async function scopeSchoolIds(req: Request): Promise<string[]> {
  const u = req.user;
  if (!u) return [];
  if (u.schoolId) return [u.schoolId];
  const schools = await prisma.school.findMany({ where: { orgId: u.orgId }, select: { id: true } });
  return schools.map((s) => s.id);
}

// ?schoolId= أو x-branch-id بيتقبل بس جوه النطاق، وإلا 403
export async function resolveSchoolId(req: Request, requested?: string | null): Promise<string> {
  const scope = await scopeSchoolIds(req);
  const want = requested ?? req.header("x-branch-id") ?? null;
  if (want) {
    if (!scope.includes(want)) throw new HttpError(403, "out_of_scope", "خارج نطاقك", "Out of scope");
    return want;
  }
  if (scope.length === 1) return scope[0]!;
  throw new HttpError(400, "branch_required", "حدّد الفرع", "Specify the branch");
}

// تعديل حساب تاني: نفس المؤسسة، ونطاقك يغطّي نطاقه، ومتساويش ولا أعلى منك (org-wide فوق الفرع)
export async function canManageAccount(req: Request, targetId: string): Promise<boolean> {
  const me = req.user;
  if (!me) return false;
  const target = await prisma.user.findUnique({ where: { id: targetId } });
  if (!target || target.orgId !== me.orgId) return false;
  if (target.id === me.id) return false;
  if (me.schoolId) return target.schoolId === me.schoolId; // مدير فرع: فرعه بس
  return true; // مستوى المؤسسة
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: { code: err.code, ar: err.ar, en: err.en } });
  if (err && typeof err === "object" && "issues" in err)
    return res.status(400).json({ error: { code: "validation_error", ar: "بيانات غير صالحة", en: "Invalid data" } });
  // قيد فريد في القاعدة (بريد أو كود مكرر) = تعارض 409 مش خطأ سيرفر
  if (err && typeof err === "object" && (err as { code?: string }).code === "P2002")
    return res.status(409).json({ error: { code: "already_exists", ar: "القيمة مستخدمة بالفعل", en: "Value already in use" } });
  console.error(err); // التفاصيل في اللوج بس
  res.status(500).json({ error: { code: "internal_error", ar: "حدث خطأ", en: "Something went wrong" } });
}
