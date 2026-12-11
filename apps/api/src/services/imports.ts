import { cfg } from "../core/settingsRegistry";
import crypto from "node:crypto";
import { t, type Locale } from "@lms/shared";
import { prisma } from "../core/db";
import { blindIndex, encryptField, normalizeNationalId } from "../core/crypto";
import { hashPassword, randomToken } from "../core/security";
import { latinDigits, type Table } from "../core/tabular";

export type ImportKind = "teachers" | "students" | "sections" | "enrollments";
export const IMPORT_KINDS: ImportKind[] = ["teachers", "students", "sections", "enrollments"];
export type RowError = { row: number; field: string; message: string };
export type Credential = { kind: string; name: string; email: string; password: string };
export type Plan = {
  errors: RowError[];
  summary: Record<string, number | string[]>;
  apply: () => Promise<{ credentials: Credential[]; created: Record<string, number> }>;
};

type Field = { key: string; aliases: string[]; required?: boolean };
type Row = Record<string, string> & { _row: number };
type Ctx = { orgId: string; schoolId: string; country: string; institutionType: string; locale: Locale; createdBy: string; createMissingUnits: boolean };

const norm = (h: string) => latinDigits(h).toLowerCase().replace(/[\s_\-.]/g, "");

const SPECS: Record<ImportKind, Field[]> = {
  teachers: [
    { key: "name", aliases: ["الاسم", "اسم المعلم", "name"], required: true },
    { key: "email", aliases: ["البريد", "البريد الإلكتروني", "email"], required: true },
    { key: "phone", aliases: ["الهاتف", "الموبايل", "phone"] },
  ],
  students: [
    { key: "studentNo", aliases: ["رقم الطالب", "الكود", "studentno", "studentid", "id"], required: true },
    { key: "name", aliases: ["الاسم", "اسم الطالب", "name"], required: true },
    { key: "unit", aliases: ["الصف", "الفصل", "الدفعة", "unit", "grade", "class"], required: true },
    { key: "email", aliases: ["البريد", "البريد الإلكتروني", "email"] },
    { key: "gender", aliases: ["النوع", "الجنس", "gender"] },
    { key: "birthDate", aliases: ["تاريخ الميلاد", "birthdate", "dob"] },
    { key: "nationalId", aliases: ["الرقم القومي", "nationalid"] },
    ...[1, 2].flatMap((n) => [
      { key: `g${n}Name`, aliases: [`اسم ولي الأمر ${n}`, `guardian${n}name`] },
      { key: `g${n}Email`, aliases: [`بريد ولي الأمر ${n}`, `guardian${n}email`] },
      { key: `g${n}Phone`, aliases: [`هاتف ولي الأمر ${n}`, `guardian${n}phone`] },
      { key: `g${n}Relation`, aliases: [`صلة القرابة ${n}`, `guardian${n}relation`] },
    ]),
  ],
  sections: [
    { key: "courseCode", aliases: ["كود المقرر", "كود المادة", "coursecode"], required: true },
    { key: "courseName", aliases: ["اسم المقرر", "اسم المادة", "coursename"] },
    { key: "term", aliases: ["الترم", "الفصل الدراسي", "term"], required: true },
    { key: "sectionName", aliases: ["الشعبة", "اسم الشعبة", "section", "sectionname"], required: true },
    { key: "kind", aliases: ["النوع", "kind"] },
    { key: "parentSection", aliases: ["الشعبة الأم", "parentsection"] },
    { key: "unit", aliases: ["الصف", "الفصل", "الدفعة", "unit", "class"] },
    { key: "capacity", aliases: ["السعة", "capacity"] },
    { key: "creditHours", aliases: ["الساعات المعتمدة", "credithours"] },
    { key: "staff", aliases: ["المعلمون", "هيئة التدريس", "staff", "teachers"] },
  ],
  enrollments: [
    { key: "studentNo", aliases: ["رقم الطالب", "الكود", "studentno", "studentid"], required: true },
    { key: "courseCode", aliases: ["كود المقرر", "كود المادة", "coursecode"], required: true },
    { key: "term", aliases: ["الترم", "الفصل الدراسي", "term"], required: true },
    { key: "sectionName", aliases: ["الشعبة", "اسم الشعبة", "section", "sectionname"], required: true },
  ],
};

export function templateFor(kind: ImportKind, locale: Locale): string[][] {
  const examples: Record<ImportKind, string[]> = {
    teachers: [t("سلمى حسن", "Salma Hassan", locale), "salma@school.test", "01000000000"],
    students: ["1001", t("منى أحمد", "Mona Ahmed", locale), t("الصف الرابع", "Grade 4", locale), "", t("أنثى", "female", locale), "2015-05-03", "", t("أحمد علي", "Ahmed Ali", locale), "ahmed@mail.test", "01000000001", t("أب", "father", locale), "", "", "", ""],
    sections: ["MATH4", t("الرياضيات", "Math", locale), t("الترم الأول", "Term 1", locale), "4/A", "class", "", t("الصف الرابع", "Grade 4", locale), "30", "", "salma@school.test"],
    enrollments: ["1001", "MATH4", t("الترم الأول", "Term 1", locale), "4/A"],
  };
  return [SPECS[kind].map((f) => (locale === "ar" ? f.aliases[0]! : f.key)), examples[kind]];
}

function mapRows(kind: ImportKind, table: Table, ctx: Ctx): { rows: Row[]; errors: RowError[] } {
  const spec = SPECS[kind];
  const idx = new Map<string, number>();
  table.headers.forEach((h, i) => {
    const n = norm(h);
    const f = spec.find((s) => norm(s.key) === n || s.aliases.some((a) => norm(a) === n));
    if (f && !idx.has(f.key)) idx.set(f.key, i);
  });
  const errors: RowError[] = [];
  for (const f of spec.filter((s) => s.required))
    if (!idx.has(f.key)) errors.push({ row: 1, field: f.key, message: t(`العمود المطلوب غير موجود: ${f.aliases[0]}`, `Missing required column: ${f.key}`, ctx.locale) });
  const rows = table.rows.map((cells, i) => {
    const r: Row = { _row: i + 2 } as Row;
    for (const f of spec) r[f.key] = cells[idx.get(f.key) ?? -1]?.trim() ?? "";
    return r;
  });
  return { rows, errors };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const lc = (s: string) => s.trim().toLowerCase();

function parseDate(v: string): Date | null {
  const s = latinDigits(v);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  let y: number, mo: number, d: number;
  if (m) { y = +m[1]!; mo = +m[2]!; d = +m[3]!; }
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) { d = +m[1]!; mo = +m[2]!; y = +m[3]!; }
  else return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt : null;
}

function parseGender(v: string): "male" | "female" | null | undefined {
  if (!v) return undefined;
  const s = lc(v);
  if (["m", "male", "ذكر"].includes(s)) return "male";
  if (["f", "female", "أنثى", "انثى"].includes(s)) return "female";
  return null;
}

async function hashMany(passwords: string[]): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < passwords.length; i += 16) out.push(...(await Promise.all(passwords.slice(i, i + 16).map(hashPassword))));
  return out;
}
const newPassword = () => randomToken().slice(0, 12);

async function roleIds(orgId: string) {
  const roles = await prisma.role.findMany({ where: { orgId, key: { in: ["teacher", "student", "guardian"] } } });
  return Object.fromEntries(roles.map((r) => [r.key, r.id])) as Record<string, string>;
}

export async function planImport(kind: ImportKind, table: Table, ctx: Ctx): Promise<Plan> {
  const { rows, errors } = mapRows(kind, table, ctx);
  if (errors.length) return { errors, summary: { rows: rows.length }, apply: async () => ({ credentials: [], created: {} }) };
  if (rows.length === 0) return { errors: [{ row: 1, field: "", message: t("الملف فارغ", "File is empty", ctx.locale) }], summary: { rows: 0 }, apply: async () => ({ credentials: [], created: {} }) };
  const maxRows = await cfg("import.maxRows");
  if (rows.length > maxRows) return { errors: [{ row: 1, field: "", message: t(`أكثر من ${maxRows} صف، قسّم الملف`, `More than ${maxRows} rows, split the file`, ctx.locale) }], summary: { rows: rows.length }, apply: async () => ({ credentials: [], created: {} }) };
  const fn = { teachers: planTeachers, students: planStudents, sections: planSections, enrollments: planEnrollments }[kind];
  return fn(rows, ctx);
}

const err = (errors: RowError[], row: number, field: string, message: string) => errors.push({ row, field, message });

// ---------- المعلمون ----------
async function planTeachers(rows: Row[], ctx: Ctx): Promise<Plan> {
  const errors: RowError[] = [];
  const existing = new Map((await prisma.user.findMany({ where: { orgId: ctx.orgId }, select: { id: true, email: true, kind: true } })).map((u) => [u.email, u]));
  const seen = new Map<string, number>();
  const fresh: Row[] = [];
  let unchanged = 0;
  for (const r of rows) {
    const email = lc(r.email);
    if (r.name.length < 2 || r.name.length > 120) err(errors, r._row, "name", t("الاسم يجب أن يكون بين حرفين و120 حرفًا", "Name must be 2 to 120 characters", ctx.locale));
    if (!EMAIL_RE.test(email)) { err(errors, r._row, "email", t("بريد إلكتروني غير صالح", "Invalid email", ctx.locale)); continue; }
    if (seen.has(email)) { err(errors, r._row, "email", t(`البريد مكرر مع الصف ${seen.get(email)}`, `Duplicate of row ${seen.get(email)}`, ctx.locale)); continue; }
    seen.set(email, r._row);
    const ex = existing.get(email);
    if (ex) { if (ex.kind === "teacher") unchanged++; else err(errors, r._row, "email", t("البريد مستخدم لحساب آخر ليس معلمًا", "Email belongs to a non-teacher account", ctx.locale)); continue; }
    fresh.push(r);
  }
  return {
    errors, summary: { rows: rows.length, willCreate: fresh.length, unchanged },
    apply: async () => {
      const roles = await roleIds(ctx.orgId);
      const pws = fresh.map(newPassword), hashes = await hashMany(pws);
      const creds: Credential[] = [];
      const users = fresh.map((r, i) => {
        creds.push({ kind: "teacher", name: r.name, email: lc(r.email), password: pws[i]! });
        return { id: crypto.randomUUID(), orgId: ctx.orgId, schoolId: ctx.schoolId, email: lc(r.email), name: r.name, phone: r.phone || null, passwordHash: hashes[i]!, mustChangePw: true, kind: "teacher" };
      });
      await prisma.$transaction(async (tx) => {
        await tx.user.createMany({ data: users });
        await tx.userRole.createMany({ data: users.map((u) => ({ userId: u.id, roleId: roles.teacher! })) });
      }, { timeout: 120000 });
      return { credentials: creds, created: { teachers: users.length } };
    },
  };
}

// ---------- الطلاب وأولياء الأمور ----------
async function planStudents(rows: Row[], ctx: Ctx): Promise<Plan> {
  const errors: RowError[] = [];
  const [units, users, profiles] = await Promise.all([
    prisma.unit.findMany({ where: { orgId: ctx.orgId, schoolId: ctx.schoolId } }),
    prisma.user.findMany({ where: { orgId: ctx.orgId }, select: { id: true, email: true, kind: true, schoolId: true } }),
    prisma.studentProfile.findMany({ where: { orgId: ctx.orgId }, select: { userId: true, studentNo: true, schoolId: true, nationalIdHash: true } }),
  ]);
  const unitByName = new Map(units.map((u) => [lc(u.name), u]));
  // اسم صف مكرر تحت مراحل مختلفة: الاستيراد بالاسم يبقى غامض، فنرفضه بدل ما نخمّن
  const ambiguous = new Set(units.filter((u, i) => units.findIndex((x) => lc(x.name) === lc(u.name)) !== i).map((u) => lc(u.name)));
  const userByEmail = new Map(users.map((u) => [u.email, u]));
  const profByNo = new Map(profiles.map((p) => [p.studentNo, p]));
  const nidOwner = new Map(profiles.filter((p) => p.nationalIdHash).map((p) => [p.nationalIdHash!, p.studentNo]));
  const orgMustHaveGuardian = ctx.institutionType === "school";

  const seenNo = new Map<string, number>();
  const seenEmail = new Map<string, number>();
  const seenNid = new Map<string, number>();
  const newUnitNames = new Map<string, string>();
  type G = { name: string; email: string; phone: string; relation: string };
  type S = { row: Row; no: string; unitKey: string; gender: string | null; birth: Date | null; nid: string | null; email: string | null; guardians: G[]; existing: boolean };
  const ok: S[] = [];

  for (const r of rows) {
    const n0 = errors.length;
    const no = latinDigits(r.studentNo);
    if (!/^[\w\-./]{1,30}$/u.test(no)) err(errors, r._row, "studentNo", t("رقم الطالب غير صالح", "Invalid student number", ctx.locale));
    else if (seenNo.has(no)) err(errors, r._row, "studentNo", t(`رقم الطالب مكرر مع الصف ${seenNo.get(no)}`, `Duplicate of row ${seenNo.get(no)}`, ctx.locale));
    else seenNo.set(no, r._row);
    if (r.name.length < 2 || r.name.length > 120) err(errors, r._row, "name", t("الاسم يجب أن يكون بين حرفين و120 حرفًا", "Name must be 2 to 120 characters", ctx.locale));

    const unitKey = lc(r.unit);
    if (!r.unit) err(errors, r._row, "unit", t("الصف مطلوب", "Grade is required", ctx.locale));
    else if (ambiguous.has(unitKey)) err(errors, r._row, "unit", t(`اسم الصف مكرر في أكثر من مرحلة: ${r.unit}`, `Grade name exists in more than one stage: ${r.unit}`, ctx.locale));
    else if (!unitByName.has(unitKey)) {
      if (ctx.createMissingUnits) newUnitNames.set(unitKey, r.unit);
      else err(errors, r._row, "unit", t(`الصف غير موجود: ${r.unit}`, `Unknown grade: ${r.unit}`, ctx.locale));
    }

    let gender: string | null = null;
    const g = parseGender(r.gender);
    if (g === null) err(errors, r._row, "gender", t("النوع يجب أن يكون ذكر أو أنثى", "Gender must be male or female", ctx.locale)); else gender = g ?? null;

    let birth: Date | null = null;
    if (r.birthDate) {
      birth = parseDate(r.birthDate);
      if (!birth) err(errors, r._row, "birthDate", t("تاريخ ميلاد غير صالح (استخدم 2015-05-03)", "Invalid birth date (use 2015-05-03)", ctx.locale));
      else {
        const age = (Date.now() - birth.getTime()) / (365.25 * 864e5);
        if (age < 2 || age > 80) { err(errors, r._row, "birthDate", t("تاريخ الميلاد غير منطقي", "Birth date is not plausible", ctx.locale)); birth = null; }
      }
    }

    let nid: string | null = null;
    if (r.nationalId) {
      nid = normalizeNationalId(r.nationalId);
      const valid = ctx.country === "EG" ? /^\d{14}$/.test(nid) : /^[A-Za-z0-9]{5,20}$/.test(nid);
      if (!valid) { err(errors, r._row, "nationalId", t("الرقم القومي غير صالح", "Invalid national ID", ctx.locale)); nid = null; }
      else {
        const h = blindIndex(ctx.orgId, nid);
        const owner = nidOwner.get(h);
        if (seenNid.has(h)) err(errors, r._row, "nationalId", t(`الرقم القومي مكرر مع الصف ${seenNid.get(h)}`, `National ID duplicates row ${seenNid.get(h)}`, ctx.locale));
        else if (owner && owner !== no) err(errors, r._row, "nationalId", t("الرقم القومي مسجل لطالب آخر", "National ID belongs to another student", ctx.locale));
        seenNid.set(h, r._row);
      }
    }

    let email: string | null = null;
    if (r.email) {
      email = lc(r.email);
      const ex = userByEmail.get(email);
      if (!EMAIL_RE.test(email)) err(errors, r._row, "email", t("بريد غير صالح", "Invalid email", ctx.locale));
      else if (seenEmail.has(email)) err(errors, r._row, "email", t(`البريد مكرر مع الصف ${seenEmail.get(email)}`, `Duplicate of row ${seenEmail.get(email)}`, ctx.locale));
      else if (ex && !(profByNo.get(no)?.userId === ex.id)) err(errors, r._row, "email", t("البريد مستخدم لحساب آخر", "Email belongs to another account", ctx.locale));
      seenEmail.set(email, r._row);
    }

    const guardians: G[] = [];
    for (const n of [1, 2]) {
      const gn = r[`g${n}Name`]!, ge = lc(r[`g${n}Email`]!), gp = r[`g${n}Phone`]!, gr = r[`g${n}Relation`]!;
      if (!gn && !ge && !gp) continue;
      if (!EMAIL_RE.test(ge)) { err(errors, r._row, `g${n}Email`, t("بريد ولي الأمر غير صالح أو ناقص", "Guardian email is invalid or missing", ctx.locale)); continue; }
      if (gn.length < 2) { err(errors, r._row, `g${n}Name`, t("اسم ولي الأمر مطلوب", "Guardian name is required", ctx.locale)); continue; }
      const ex = userByEmail.get(ge);
      if (ex && ex.kind !== "guardian") { err(errors, r._row, `g${n}Email`, t("بريد ولي الأمر مستخدم لحساب ليس ولي أمر", "Guardian email belongs to a non-guardian account", ctx.locale)); continue; }
      guardians.push({ name: gn, email: ge, phone: gp, relation: ["father", "mother", "parent", "other"].includes(lc(gr)) ? lc(gr) : /أب/.test(gr) ? "father" : /أم/.test(gr) ? "mother" : "parent" });
    }
    if (guardians.length === 2 && guardians[0]!.email === guardians[1]!.email) err(errors, r._row, "g2Email", t("ولي الأمر الثاني مطابق للأول", "Second guardian equals the first", ctx.locale));
    if (orgMustHaveGuardian && guardians.length === 0 && errors.length === n0) err(errors, r._row, "g1Email", t("ولي الأمر الأول مطلوب للمدارس", "First guardian is required for schools", ctx.locale));
    if (errors.length === n0) ok.push({ row: r, no, unitKey, gender, birth, nid, email, guardians, existing: profByNo.has(no) });
  }

  const guardianEmails = new Set(ok.flatMap((s) => s.guardians.map((g) => g.email)));
  const newGuardians = [...guardianEmails].filter((e) => !userByEmail.has(e));
  const summary = {
    rows: rows.length, willCreate: ok.filter((s) => !s.existing).length, willUpdate: ok.filter((s) => s.existing).length,
    newGuardians: newGuardians.length, linkedExistingGuardians: guardianEmails.size - newGuardians.length,
    newUnits: [...newUnitNames.values()],
  };

  return {
    errors, summary,
    apply: async () => {
      const roles = await roleIds(ctx.orgId);
      const org = await prisma.organization.findUnique({ where: { id: ctx.orgId }, select: { code: true } });
      const creds: Credential[] = [];
      const unitIds = new Map(units.map((u) => [lc(u.name), u.id]));
      const guardianId = new Map(users.filter((u) => u.kind === "guardian").map((u) => [u.email, u.id]));

      // كلمات المرور العشوائية: لكل حساب جديد كلمة مختلفة بتترجع مرة واحدة
      const newStudents = ok.filter((s) => !s.existing);
      const studentPw = newStudents.map(newPassword), guardianPw = newGuardians.map(newPassword);
      const hashes = await hashMany([...studentPw, ...guardianPw]);
      const gNames = new Map(ok.flatMap((s) => s.guardians.map((g) => [g.email, g] as const)));

      await prisma.$transaction(async (tx) => {
        for (const [key, name] of newUnitNames) {
          const u = await tx.unit.create({ data: { orgId: ctx.orgId, schoolId: ctx.schoolId, kind: "grade", name } });
          unitIds.set(key, u.id);
        }
        const gUsers = newGuardians.map((email, i) => {
          const g = gNames.get(email)!;
          const id = crypto.randomUUID();
          guardianId.set(email, id);
          creds.push({ kind: "guardian", name: g.name, email, password: guardianPw[i]! });
          return { id, orgId: ctx.orgId, schoolId: ctx.schoolId, email, name: g.name, phone: g.phone || null, passwordHash: hashes[newStudents.length + i]!, mustChangePw: true, kind: "guardian" };
        });
        const sUsers: any[] = [], sProfiles: any[] = [], links: any[] = [];
        newStudents.forEach((s, i) => {
          const id = crypto.randomUUID();
          const email = s.email ?? `${s.no.toLowerCase().replace(/[^a-z0-9]/g, "")}@s.${org!.code.toLowerCase()}.invalid`;
          creds.push({ kind: "student", name: s.row.name, email, password: studentPw[i]! });
          sUsers.push({ id, orgId: ctx.orgId, schoolId: ctx.schoolId, email, name: s.row.name, passwordHash: hashes[i]!, mustChangePw: true, kind: "student" });
          sProfiles.push({ userId: id, orgId: ctx.orgId, schoolId: ctx.schoolId, studentNo: s.no, unitId: unitIds.get(s.unitKey)!, gender: s.gender, birthDate: s.birth, nationalIdEnc: s.nid ? encryptField(s.nid) : null, nationalIdHash: s.nid ? blindIndex(ctx.orgId, s.nid) : null });
          s.guardians.forEach((g, gi) => links.push({ guardianId: guardianId.get(g.email)!, studentId: id, relation: g.relation, isPrimary: gi === 0 }));
        });
        await tx.user.createMany({ data: [...gUsers, ...sUsers] });
        await tx.userRole.createMany({ data: [...gUsers.map((u) => ({ userId: u.id, roleId: roles.guardian! })), ...sUsers.map((u) => ({ userId: u.id, roleId: roles.student! }))] });
        await tx.studentProfile.createMany({ data: sProfiles });
        await tx.guardianLink.createMany({ data: links, skipDuplicates: true });
        // طلاب موجودين: بنحدّث بياناتهم وبنضيف أولياء الأمور من غير ما نمسح روابط قديمة
        for (const s of ok.filter((x) => x.existing)) {
          const p = profByNo.get(s.no)!;
          await tx.user.update({ where: { id: p.userId }, data: { name: s.row.name } });
          await tx.studentProfile.update({ where: { userId: p.userId }, data: { unitId: unitIds.get(s.unitKey)!, ...(s.gender ? { gender: s.gender } : {}), ...(s.birth ? { birthDate: s.birth } : {}), ...(s.nid ? { nationalIdEnc: encryptField(s.nid), nationalIdHash: blindIndex(ctx.orgId, s.nid) } : {}) } });
          await tx.guardianLink.createMany({ data: s.guardians.map((g, gi) => ({ guardianId: guardianId.get(g.email)!, studentId: p.userId, relation: g.relation, isPrimary: gi === 0 })), skipDuplicates: true });
        }
      }, { timeout: 300000, maxWait: 30000 });
      return { credentials: creds, created: { students: newStudents.length, guardians: newGuardians.length, units: newUnitNames.size, updated: ok.length - newStudents.length } };
    },
  };
}

// ---------- الشعب ----------
const STAFF_ROLES = ["teacher", "lecturer", "ta", "coordinator"];
async function planSections(rows: Row[], ctx: Ctx): Promise<Plan> {
  const errors: RowError[] = [];
  const [terms, units, courses, sections, teachers] = await Promise.all([
    prisma.term.findMany({ where: { orgId: ctx.orgId } }),
    prisma.unit.findMany({ where: { orgId: ctx.orgId, schoolId: ctx.schoolId } }),
    prisma.course.findMany({ where: { orgId: ctx.orgId, schoolId: ctx.schoolId } }),
    prisma.section.findMany({ where: { orgId: ctx.orgId, schoolId: ctx.schoolId } }),
    prisma.user.findMany({ where: { orgId: ctx.orgId, kind: { in: ["teacher", "staff"] }, OR: [{ schoolId: ctx.schoolId }, { schoolId: null }] }, select: { id: true, email: true } }),
  ]);
  const termByName = new Map(terms.map((x) => [lc(x.name), x]));
  const unitByName = new Map(units.map((x) => [lc(x.name), x]));
  const courseByCode = new Map(courses.map((x) => [lc(x.code), x]));
  const teacherByEmail = new Map(teachers.map((x) => [x.email, x.id]));
  const existingSec = new Set(sections.map((s) => `${s.courseId}|${s.termId}|${lc(s.name)}`));
  const seen = new Map<string, number>();
  type P = { row: Row; course: string; term: string; kind: string; staff: { userId: string; role: string }[]; unitId: string | null };
  const ok: P[] = [];
  const newCourses = new Map<string, { code: string; name: string; creditHours: number | null }>();
  for (const r of rows) {
    const n0 = errors.length;
    const code = r.courseCode, ck = lc(code);
    const term = termByName.get(lc(r.term));
    if (!term) err(errors, r._row, "term", t(`الترم غير موجود: ${r.term}`, `Unknown term: ${r.term}`, ctx.locale));
    if (!courseByCode.has(ck) && !newCourses.has(ck)) {
      if (!r.courseName) err(errors, r._row, "courseName", t("اسم المقرر مطلوب لمقرر جديد", "Course name is required for a new course", ctx.locale));
      else {
        const ch = r.creditHours ? Number(latinDigits(r.creditHours)) : null;
        if (ch !== null && (!Number.isInteger(ch) || ch < 0 || ch > 30)) err(errors, r._row, "creditHours", t("الساعات المعتمدة غير صالحة", "Invalid credit hours", ctx.locale));
        else newCourses.set(ck, { code, name: r.courseName, creditHours: ch });
      }
    }
    const kind = lc(r.kind) || "class";
    if (!["class", "lecture", "tutorial", "lab"].includes(kind)) err(errors, r._row, "kind", t("نوع الشعبة: class أو lecture أو tutorial أو lab", "Section kind: class, lecture, tutorial or lab", ctx.locale));
    if (["tutorial", "lab"].includes(kind) && !r.parentSection) err(errors, r._row, "parentSection", t("السكشن والمعمل يحتاجان شعبة أم", "Tutorial and lab need a parent section", ctx.locale));
    const dupKey = `${ck}|${lc(r.term)}|${lc(r.sectionName)}`;
    if (!r.sectionName) err(errors, r._row, "sectionName", t("اسم الشعبة مطلوب", "Section name is required", ctx.locale));
    else if (seen.has(dupKey)) err(errors, r._row, "sectionName", t(`الشعبة مكررة مع الصف ${seen.get(dupKey)}`, `Duplicate of row ${seen.get(dupKey)}`, ctx.locale));
    else seen.set(dupKey, r._row);
    if (term && courseByCode.has(ck) && existingSec.has(`${courseByCode.get(ck)!.id}|${term.id}|${lc(r.sectionName)}`)) err(errors, r._row, "sectionName", t("الشعبة موجودة بالفعل", "Section already exists", ctx.locale));
    let unitId: string | null = null;
    if (r.unit) { const u = unitByName.get(lc(r.unit)); if (!u) err(errors, r._row, "unit", t(`الصف غير موجود: ${r.unit}`, `Unknown grade: ${r.unit}`, ctx.locale)); else unitId = u.id; }
    if (r.capacity && !(Number.isInteger(+latinDigits(r.capacity)) && +latinDigits(r.capacity) > 0 && +latinDigits(r.capacity) <= 2000)) err(errors, r._row, "capacity", t("السعة غير صالحة", "Invalid capacity", ctx.locale));

    const staff: { userId: string; role: string }[] = [];
    const defaultRole = kind === "lecture" ? "lecturer" : kind === "class" ? "teacher" : "ta";
    for (const part of r.staff.split(/[;|,]/).map((x) => x.trim()).filter(Boolean)) {
      const [maybeRole, maybeEmail] = part.includes(":") ? part.split(":") : [defaultRole, part];
      const email = lc(maybeEmail!);
      const role = lc(maybeRole!);
      if (!STAFF_ROLES.includes(role)) { err(errors, r._row, "staff", t(`دور غير معروف: ${role}`, `Unknown role: ${role}`, ctx.locale)); continue; }
      const uid = teacherByEmail.get(email);
      if (!uid) err(errors, r._row, "staff", t(`المعلم غير موجود: ${email}`, `Unknown teacher: ${email}`, ctx.locale));
      else staff.push({ userId: uid, role });
    }
    if (errors.length === n0) ok.push({ row: r, course: ck, term: lc(r.term), kind, staff, unitId });
  }
  // الشعبة الأم لازم تكون موجودة في الملف أو في القاعدة لنفس المقرر والترم
  for (const p of ok.filter((x) => x.row.parentSection)) {
    const inFile = seen.has(`${p.course}|${p.term}|${lc(p.row.parentSection)}`);
    const c = courseByCode.get(p.course), tm = termByName.get(p.term);
    const inDb = c && tm && existingSec.has(`${c.id}|${tm.id}|${lc(p.row.parentSection)}`);
    if (!inFile && !inDb) err(errors, p.row._row, "parentSection", t(`الشعبة الأم غير موجودة: ${p.row.parentSection}`, `Parent section not found: ${p.row.parentSection}`, ctx.locale));
  }
  return {
    errors, summary: { rows: rows.length, willCreate: ok.length, newCourses: newCourses.size },
    apply: async () => {
      await prisma.$transaction(async (tx) => {
        const courseId = new Map(courses.map((c) => [lc(c.code), c.id]));
        for (const [k, c] of newCourses) courseId.set(k, (await tx.course.create({ data: { orgId: ctx.orgId, schoolId: ctx.schoolId, code: c.code, name: c.name, creditHours: c.creditHours } })).id);
        const created = new Map<string, string>();
        const find = (course: string, term: string, name: string) => created.get(`${course}|${term}|${lc(name)}`)
          ?? sections.find((s) => s.courseId === courseId.get(course) && s.termId === termByName.get(term)?.id && lc(s.name) === lc(name))?.id;
        // الأم الأول وبعدين الأولاد
        for (const pass of [false, true]) for (const p of ok.filter((x) => !!x.row.parentSection === pass)) {
          const s = await tx.section.create({ data: {
            orgId: ctx.orgId, schoolId: ctx.schoolId, termId: termByName.get(p.term)!.id, courseId: courseId.get(p.course)!, unitId: p.unitId,
            kind: p.kind, name: p.row.sectionName, capacity: p.row.capacity ? +latinDigits(p.row.capacity) : null,
            parentId: pass ? find(p.course, p.term, p.row.parentSection)! : null,
            staff: { create: p.staff } } });
          created.set(`${p.course}|${p.term}|${lc(p.row.sectionName)}`, s.id);
        }
      }, { timeout: 120000 });
      return { credentials: [], created: { sections: ok.length, courses: newCourses.size } };
    },
  };
}

// ---------- التسجيل في الشعب ----------
async function planEnrollments(rows: Row[], ctx: Ctx): Promise<Plan> {
  const errors: RowError[] = [];
  const [students, terms, courses, sections, counts] = await Promise.all([
    prisma.studentProfile.findMany({ where: { orgId: ctx.orgId, schoolId: ctx.schoolId }, select: { userId: true, studentNo: true } }),
    prisma.term.findMany({ where: { orgId: ctx.orgId } }),
    prisma.course.findMany({ where: { orgId: ctx.orgId, schoolId: ctx.schoolId } }),
    prisma.section.findMany({ where: { orgId: ctx.orgId, schoolId: ctx.schoolId } }),
    prisma.enrollment.groupBy({ by: ["sectionId"], where: { orgId: ctx.orgId, schoolId: ctx.schoolId, status: "active" }, _count: true }),
  ]);
  const stu = new Map(students.map((s) => [s.studentNo, s.userId]));
  const termBy = new Map(terms.map((x) => [lc(x.name), x.id]));
  const courseBy = new Map(courses.map((x) => [lc(x.code), x.id]));
  const secBy = new Map(sections.map((s) => [`${s.courseId}|${s.termId}|${lc(s.name)}`, s]));
  const load = new Map(counts.map((c) => [c.sectionId, c._count]));
  const existing = new Set((await prisma.enrollment.findMany({ where: { orgId: ctx.orgId, schoolId: ctx.schoolId }, select: { sectionId: true, studentId: true } })).map((e) => `${e.sectionId}|${e.studentId}`));
  const seen = new Set<string>();
  const ok: { studentId: string; sectionId: string }[] = [];
  let already = 0;
  for (const r of rows) {
    const n0 = errors.length;
    const sid = stu.get(latinDigits(r.studentNo));
    if (!sid) err(errors, r._row, "studentNo", t(`الطالب غير موجود: ${r.studentNo}`, `Unknown student: ${r.studentNo}`, ctx.locale));
    const cid = courseBy.get(lc(r.courseCode));
    if (!cid) err(errors, r._row, "courseCode", t(`المقرر غير موجود: ${r.courseCode}`, `Unknown course: ${r.courseCode}`, ctx.locale));
    const tid = termBy.get(lc(r.term));
    if (!tid) err(errors, r._row, "term", t(`الترم غير موجود: ${r.term}`, `Unknown term: ${r.term}`, ctx.locale));
    const sec = cid && tid ? secBy.get(`${cid}|${tid}|${lc(r.sectionName)}`) : undefined;
    if (cid && tid && !sec) err(errors, r._row, "sectionName", t(`الشعبة غير موجودة: ${r.sectionName}`, `Unknown section: ${r.sectionName}`, ctx.locale));
    if (errors.length !== n0 || !sid || !sec) continue;
    const key = `${sec.id}|${sid}`;
    if (existing.has(key)) { already++; continue; }
    if (seen.has(key)) { err(errors, r._row, "studentNo", t("تسجيل مكرر في الملف", "Duplicate enrollment in file", ctx.locale)); continue; }
    seen.add(key);
    load.set(sec.id, (load.get(sec.id) ?? 0) + 1);
    if (sec.capacity && load.get(sec.id)! > sec.capacity) { err(errors, r._row, "sectionName", t(`الشعبة ${sec.name} اكتملت (السعة ${sec.capacity})`, `Section ${sec.name} is full (capacity ${sec.capacity})`, ctx.locale)); continue; }
    ok.push({ studentId: sid, sectionId: sec.id });
  }
  return {
    errors, summary: { rows: rows.length, willCreate: ok.length, alreadyEnrolled: already },
    apply: async () => {
      await prisma.enrollment.createMany({ data: ok.map((e) => ({ ...e, orgId: ctx.orgId, schoolId: ctx.schoolId })), skipDuplicates: true });
      return { credentials: [], created: { enrollments: ok.length } };
    },
  };
}
