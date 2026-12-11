import { assertNotSmsManaged } from "../services/integration/guard";
import { Router, type Request } from "express";
import { t } from "@lms/shared";
import { audit } from "../core/audit";
import { prisma } from "../core/db";
import { authUser, HttpError, requirePermission, resolveSchoolId } from "../core/middleware";
import { parseTable, toCsv } from "../core/tabular";
import { IMPORT_KINDS, planImport, templateFor, type ImportKind } from "../services/imports";

export const importRouter = Router();
importRouter.use(authUser);
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const MAX = 5 * 1024 * 1024;

async function body(req: Request): Promise<Buffer> {
  const chunks: Buffer[] = []; let n = 0;
  for await (const c of req) { n += (c as Buffer).length; if (n > MAX) throw new HttpError(413, "file_too_large", "الملف أكبر من 5 ميجا", "File is larger than 5 MB"); chunks.push(c as Buffer); }
  return Buffer.concat(chunks);
}
const kindOf = (req: any): ImportKind => {
  if (!IMPORT_KINDS.includes(req.params.kind)) throw new HttpError(404, "unknown_import_kind", "نوع غير معروف", "Unknown kind");
  return req.params.kind;
};

importRouter.get("/:kind/template.csv", requirePermission("student.import"), wrap(async (req, res) => {
  const kind = kindOf(req);
  res.setHeader("content-type", "text/csv; charset=utf-8").setHeader("content-disposition", `attachment; filename="${kind}-template.csv"`);
  res.send(toCsv(templateFor(kind, req.locale)));
}));

// preview: بيتحقق ويرجّع الأخطاء برقم الصف ومن غير أي حفظ. commit: كله أو لا شيء، ويرجّع كلمات المرور مرة واحدة.
importRouter.post("/:kind", requirePermission("student.import"), wrap(async (req, res) => {
  if (req.params.kind === "students") await assertNotSmsManaged(req.user.orgId);
  const kind = kindOf(req);
  const mode = req.query.mode === "commit" ? "commit" : "preview";
  const schoolId = await resolveSchoolId(req, req.query.schoolId as string | undefined);
  const file = await body(req);
  if (!file.length) throw new HttpError(400, "empty_file", "الملف فارغ", "File is empty");
  let table;
  try { table = await parseTable(file); } catch { throw new HttpError(400, "unreadable_file", "تعذّرت قراءة الملف", "Could not read the file"); }
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: req.user.orgId } });
  const plan = await planImport(kind, table, { orgId: org.id, schoolId, country: org.country, institutionType: org.institutionType, locale: req.locale, createdBy: req.user.id, createMissingUnits: req.query.createMissingUnits === "1" });
  const shown = plan.errors.slice(0, 200);
  if (mode === "preview" || plan.errors.length) {
    if (mode === "commit") return res.status(400).json({ error: { code: "import_validation_failed", ar: "الملف فيه أخطاء ولم يُحفظ شيء", en: "The file has errors and nothing was saved" }, errors: shown, errorCount: plan.errors.length, summary: plan.summary });
    return res.json({ valid: plan.errors.length === 0, errors: shown, errorCount: plan.errors.length, summary: plan.summary });
  }
  const out = await plan.apply();
  await prisma.importBatch.create({ data: { orgId: org.id, schoolId, kind, fileName: String(req.header("x-filename") ?? "upload").slice(0, 120), rowCount: Number(plan.summary.rows), createdBy: req.user.id, summary: out.created } });
  await audit(req, { action: "import.committed", schoolId, targetType: "Import", targetId: kind, meta: out.created });
  res.setHeader("cache-control", "no-store");
  res.status(201).json({ created: out.created, credentials: out.credentials });
}));
