import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";

// رُبريك التصحيح: معايير، ولكل معيار مستويات بنقاطها. الدرجة = مجموع النقاط المختارة، متحوّلة لدرجة التكليف الكاملة.
export type Level = { label: string; points: number; description?: string };
export type Criterion = { id: string; title: string; description?: string; levels: Level[] };
export type Selection = { criterionId: string; levelIndex: number; comment?: string };

export const withIds = (cs: Omit<Criterion, "id">[] & { id?: string }[]): Criterion[] => (cs as any[]).map((c) => ({ ...c, id: c.id ?? randomUUID() }));
// أقصى مجموع ممكن: أعلى مستوى في كل معيار
export const rubricMax = (cs: Criterion[]) => cs.reduce((a, c) => a + Math.max(...c.levels.map((l) => l.points)), 0);

export function scoreRubric(cs: Criterion[], sel: Selection[], maxPoints: Prisma.Decimal): { error: string } | { total: number; score: Prisma.Decimal; scores: (Selection & { points: number })[] } {
  const max = rubricMax(cs);
  if (max <= 0) return { error: "rubric_zero" };
  if (new Set(sel.map((s) => s.criterionId)).size !== sel.length) return { error: "duplicate_criterion" };
  const scores: (Selection & { points: number })[] = [];
  for (const c of cs) {
    const s = sel.find((x) => x.criterionId === c.id);
    if (!s) return { error: "criterion_missing" };
    const lv = c.levels[s.levelIndex];
    if (!lv) return { error: "bad_level" };
    scores.push({ ...s, points: lv.points });
  }
  if (sel.some((s) => !cs.some((c) => c.id === s.criterionId))) return { error: "unknown_criterion" };
  const total = scores.reduce((a, s) => a + s.points, 0);
  return { total, score: new Prisma.Decimal(total).div(max).mul(maxPoints).toDecimalPlaces(2), scores };
}
