// Owner API v1 (docs/shared/OWNER_PANELS.md): توكن خدمة للوحة الأم، قراءة مجمّعة وأوامر موقّعة.
// مفيش بيانات أشخاص هنا: أعداد ومؤشرات بس (قانون 151/2020).
import { orgProfile } from "../core/region";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { HttpError } from "../core/middleware";
import { listOf, paging } from "../core/paging";
import { sha256, signingKeyFor, verifyRequest } from "../core/security";

export const ownerV1Router = Router();
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);

// middleware async: بينده next() لما يخلص، أو next(err) لو فشل
const mw = (fn: (req: any) => Promise<void>) => (req: any, _res: Response, next: NextFunction) => {
  fn(req).then(() => next(), next);
};

const scope = (s: string) => (req: Request, _res: Response, next: NextFunction) =>
  req.serviceToken?.scopes.includes(s) ? next() : next(new HttpError(403, "scope_required", "الصلاحية مطلوبة: " + s, "Scope required: " + s));

ownerV1Router.use(mw(async (req) => {
  const h = req.header("authorization");
  if (!h?.startsWith("Bearer svc_")) throw new HttpError(401, "service_token_required", "توكن الخدمة مطلوب", "Service token required");
  const tok = await prisma.serviceToken.findUnique({ where: { tokenHash: sha256(h.slice(7)) } });
  if (!tok || tok.revokedAt || tok.expiresAt < new Date()) throw new HttpError(401, "invalid_token", "توكن غير صالح", "Invalid token");
  const ip = req.ip ?? "";
  if (tok.allowedIps.length && !tok.allowedIps.includes(ip)) throw new HttpError(403, "ip_not_allowed", "العنوان غير مسموح", "IP not allowed");
  // IP جديد = تنبيه في سجل التدقيق
  if (!tok.knownIps.includes(ip)) {
    await prisma.serviceToken.update({ where: { id: tok.id }, data: { knownIps: { push: ip } } });
    if (tok.knownIps.length) await audit(null, { action: "owner_api.new_ip_seen", actorType: "system", targetType: "ServiceToken", targetId: tok.id, meta: { ip } });
  }
  await prisma.serviceToken.update({ where: { id: tok.id }, data: { lastUsedAt: new Date() } });
  req.serviceToken = { id: tok.id, scopes: tok.scopes };
}));

ownerV1Router.get("/health", scope("read"), wrap(async (_req, res) => {
  await prisma.$queryRaw`SELECT 1`;
  res.json({ ok: true, product: "lms", version: process.env.APP_VERSION ?? "dev", database: "ok", deployedAt: process.env.DEPLOYED_AT ?? null });
}));

const tenantOut = (o: any) => ({
  id: o.id, code: o.code, name: o.name, type: o.institutionType, status: o.status, ...orgProfile(o),
  license: o.license ? { plan: o.license.plan, features: o.license.features, expiresAt: o.license.expiresAt } : null,
  users: o._count.users,
});

ownerV1Router.get("/tenants", scope("read"), wrap(async (req, res) => {
  const { take, skip } = paging(req, 100);
  const [orgs, total] = await Promise.all([
    prisma.organization.findMany({ include: { license: true, _count: { select: { users: true } } }, orderBy: { createdAt: "asc" }, take, skip }),
    prisma.organization.count(),
  ]);
  res.json(listOf(orgs.map(tenantOut), total));
}));

ownerV1Router.get("/tenants/:id", scope("read"), wrap(async (req, res) => {
  const o = await prisma.organization.findUnique({ where: { id: req.params.id }, include: { license: true, _count: { select: { users: true } } } });
  if (!o) throw new HttpError(404, "tenant_not_found", "المؤسسة غير موجودة", "Tenant not found");
  res.json(tenantOut(o));
}));

ownerV1Router.get("/tenants/:id/usage", scope("read"), wrap(async (req, res) => {
  const org = await prisma.organization.findUnique({ where: { id: req.params.id }, include: { license: true } });
  if (!org) throw new HttpError(404, "tenant_not_found", "المؤسسة غير موجودة", "Tenant not found");
  const [users, schools, files] = await Promise.all([
    prisma.user.count({ where: { orgId: org.id } }),
    prisma.school.count({ where: { orgId: org.id } }),
    prisma.fileObject.aggregate({ where: { orgId: org.id }, _sum: { sizeBytes: true }, _count: true }),
  ]);
  res.json({ users, schools, files: files._count, storageBytes: files._sum.sizeBytes ?? 0, storageLimitMb: org.license?.storageMb ?? null });
}));

// أمر موقّع (الصيغة المعتمدة بين المنتجات): x-edu-timestamp (±5 دقايق) + idempotency-key +
// x-edu-signature: sha256=<hex> = HMAC(signingKey, `${ts}.${METHOD}.${path}.${rawBody}`) والمسار من غير query
function signed(sc: string) {
  return [scope(sc), mw(async (req) => {
    // الوقت Unix ثواني (رقم صحيح) حسب NAMING.md
    const tsRaw = req.header("x-edu-timestamp") ?? "";
    const ts = /^\d{9,12}$/.test(tsRaw) ? Number(tsRaw) : NaN;
    const key = req.header("idempotency-key");
    const sig = req.header("x-edu-signature");
    if (!key || key.length < 8 || key.length > 100 || !sig?.startsWith("sha256=") || !Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) throw new HttpError(400, "invalid_signed_headers", "ترويسات الأمر الموقّع غير صالحة", "Signed command headers invalid");
    const path = req.originalUrl.split("?")[0]!;
    const ok = verifyRequest(signingKeyFor(req.serviceToken!.id), { timestamp: tsRaw, method: req.method, path, rawBody: req.rawBody ?? "", signature: sig! });
    if (!ok) throw new HttpError(401, "bad_signature", "التوقيع غير صحيح", "Bad signature");
  })];
}

async function command(req: Request, res: Response, action: string, apply: () => Promise<object>) {
  const reason = z.string().min(5).parse(req.body?.reason);
  const key = req.header("idempotency-key")!;
  const tokenId = req.serviceToken!.id;
  const prev = await prisma.ownerCommand.findUnique({ where: { tokenId_key: { tokenId, key } } });
  if (prev) {
    if (prev.action !== action || prev.tenantId !== req.params.id) throw new HttpError(409, "idempotency_conflict", "مفتاح التكرار مستخدم لأمر آخر", "Idempotency key reused");
    return res.status(prev.status).json({ ok: true, replay: true, result: prev.response });
  }
  const org = await prisma.organization.findUnique({ where: { id: req.params.id } });
  if (!org) throw new HttpError(404, "tenant_not_found", "المؤسسة غير موجودة", "Tenant not found");
  const body = await apply();
  await prisma.ownerCommand.create({ data: { tokenId, key, action, tenantId: org.id, reason, status: 200, response: body } });
  await audit(null, { action: "owner_api." + ({ suspend: "suspended", resume: "resumed", license: "license_updated" } as Record<string, string>)[action], orgId: org.id, actorType: "system", targetType: "Organization", targetId: org.id, meta: { reason, tokenId } });
  res.json({ ok: true, replay: false, result: body });
}

ownerV1Router.post("/tenants/:id/suspend", ...signed("suspend"), wrap((req, res) =>
  command(req, res, "suspend", async () => { await prisma.organization.update({ where: { id: req.params.id }, data: { status: "suspended" } }); return { status: "suspended" }; })));
ownerV1Router.post("/tenants/:id/resume", ...signed("suspend"), wrap((req, res) =>
  command(req, res, "resume", async () => { await prisma.organization.update({ where: { id: req.params.id }, data: { status: "active" } }); return { status: "active" }; })));

const licenseBody = z.object({
  plan: z.string(), features: z.array(z.string()), maxStudents: z.number().int().positive().nullable(),
  storageMb: z.number().int().positive().nullable(), expiresAt: z.string().datetime().nullable(),
});
ownerV1Router.post("/tenants/:id/license", ...signed("license"), wrap((req, res) =>
  command(req, res, "license", async () => {
    const b = licenseBody.parse(req.body);
    const lic = await prisma.license.upsert({
      where: { orgId: req.params.id },
      update: { ...b, expiresAt: b.expiresAt ? new Date(b.expiresAt) : null },
      create: { orgId: req.params.id, ...b, expiresAt: b.expiresAt ? new Date(b.expiresAt) : null },
    });
    return { plan: lic.plan, features: lic.features, expiresAt: lic.expiresAt };
  })));
