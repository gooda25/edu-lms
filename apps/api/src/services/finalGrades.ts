import { Prisma } from "@prisma/client";
import { prisma } from "../core/db";
import { HttpError } from "../core/middleware";
import { getSetting } from "../core/settings";

export type Band = { min: number; letter: string; points: number };

// مقياس مقترح لحد ما المؤسسة تحدّد مقياسها (من إعداد grades.defaultScale أو مقياس افتراضي للمؤسسة).
// الأرقام دي مقترحة ومحتاجة مراجعة مختص جامعي (سؤال مفتوح رقم 4)، ومبتتطبّق إلا لو ما فيش مقياس للمؤسسة.
export const FALLBACK_BANDS: Band[] = [
  { min: 90, letter: "A", points: 4 }, { min: 85, letter: "B+", points: 3.5 }, { min: 80, letter: "B", points: 3 },
  { min: 75, letter: "C+", points: 2.5 }, { min: 70, letter: "C", points: 2 }, { min: 60, letter: "D", points: 1 }, { min: 0, letter: "F", points: 0 },
];

// أخطاء المقياس بترجع نص يوضّح المشكلة، أو null لو سليم
export function bandsError(bands: unknown): string | null {
  if (!Array.isArray(bands) || bands.length < 2 || bands.length > 20) return "عدد الدرجات بين 2 و20";
  const seen = new Set<string>();
  for (const b of bands as Band[]) {
    if (typeof b?.min !== "number" || b.min < 0 || b.min > 100) return "حد أدنى غير صالح";
    if (typeof b.letter !== "string" || !b.letter.trim() || b.letter.length > 4) return "حرف غير صالح";
    if (typeof b.points !== "number" || b.points < 0 || b.points > 9.99) return "نقاط غير صالحة";
    if (seen.has(b.letter)) return "حرف مكرر";
    seen.add(b.letter);
  }
  const mins = (bands as Band[]).map((b) => b.min);
  if (new Set(mins).size !== mins.length) return "حدود مكررة";
  if (Math.min(...mins) !== 0) return "أقل حد لازم يكون 0";
  return null;
}
export const sortBands = (bands: Band[]) => [...bands].sort((a, b) => b.min - a.min);

export function gradeFor(bands: Band[], percent: Prisma.Decimal): { letter: string; points: Prisma.Decimal } {
  const sorted = sortBands(bands);
  const hit = sorted.find((b) => percent.gte(b.min)) ?? sorted[sorted.length - 1]!;
  return { letter: hit.letter, points: new Prisma.Decimal(hit.points) };
}

export async function scaleFor(orgId: string, scaleId: string | null): Promise<{ id: string | null; name: string; bands: Band[] }> {
  if (scaleId) { const s = await prisma.gradeScale.findFirst({ where: { id: scaleId, orgId } }); if (s) return { id: s.id, name: s.name, bands: sortBands(s.bands as Band[]) }; }
  const def = await prisma.gradeScale.findFirst({ where: { orgId, isDefault: true } });
  if (def) return { id: def.id, name: def.name, bands: sortBands(def.bands as Band[]) };
  const platform = await getSetting<Band[] | null>("grades.defaultScale", null);
  if (platform && !bandsError(platform)) return { id: null, name: "platform", bands: sortBands(platform) };
  return { id: null, name: "fallback", bands: FALLBACK_BANDS };
}

// بعد إقفال الدرجات مفيش تغيير في عناصرها: أي تعديل بيتم من «تعديل الدرجة النهائية» بسبب مكتوب وبيتسجّل
export async function assertNotFrozen(sectionId: string) {
  const s = await prisma.section.findUnique({ where: { id: sectionId }, select: { gradesFinalizedAt: true } });
  if (s?.gradesFinalizedAt) throw new HttpError(409, "grades_frozen", "الدرجات النهائية اتقفلت. عدّل الدرجة النهائية بسبب مكتوب.", "Final grades are frozen. Amend the final grade with a written reason.");
}
