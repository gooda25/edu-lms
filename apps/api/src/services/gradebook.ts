import { Prisma } from "@prisma/client";
import { prisma } from "../core/db";

const D = (n: number | string | Prisma.Decimal) => new Prisma.Decimal(n);
const ZERO = D(0);

export type Item = { key: string; kind: "assignment" | "quiz" | "manual"; id: string; title: string; max: Prisma.Decimal; categoryId: string | null; dueAt: Date | null };
export type Cell = { score: Prisma.Decimal | null; status: "graded" | "submitted" | "missing" | "pending" | "not_released"; late?: boolean };

// عناصر الدفتر: التكليفات والاختبارات المنشورة + العناصر اليدوية. الطالب بيشوف المنشور بس.
export async function gradebookItems(sectionId: string, onlyPublished = true): Promise<Item[]> {
  const pubA = onlyPublished ? { publishedAt: { not: null } } : {};
  const [as, qs, ms] = await Promise.all([
    prisma.assignment.findMany({ where: { sectionId, ...pubA }, orderBy: { createdAt: "asc" } }),
    prisma.quiz.findMany({ where: { sectionId, ...pubA }, include: { questions: { select: { points: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.manualGradeItem.findMany({ where: { sectionId, ...pubA }, orderBy: { createdAt: "asc" } }),
  ]);
  return [
    ...as.map((a): Item => ({ key: `a:${a.id}`, kind: "assignment", id: a.id, title: a.title, max: a.maxPoints, categoryId: a.categoryId, dueAt: a.dueAt })),
    ...qs.map((q): Item => ({ key: `q:${q.id}`, kind: "quiz", id: q.id, title: q.title, max: q.questions.reduce((s, x) => s.add(x.points), ZERO), categoryId: q.categoryId, dueAt: q.closesAt })),
    ...ms.map((m): Item => ({ key: `m:${m.id}`, kind: "manual", id: m.id, title: m.title, max: m.maxPoints, categoryId: m.categoryId, dueAt: null })),
  ];
}

// درجات الطلاب لكل عنصر. released=true: الطالب (ولي الأمر) مبيشوفش غير اللي اتسلّم له. false: المعلم بيشوف المصحّح كله.
export async function scoreMatrix(items: Item[], studentIds: string[], released: boolean, now = new Date()): Promise<Map<string, Map<string, Cell>>> {
  const out = new Map<string, Map<string, Cell>>(studentIds.map((s) => [s, new Map()]));
  const aIds = items.filter((i) => i.kind === "assignment").map((i) => i.id), qIds = items.filter((i) => i.kind === "quiz").map((i) => i.id), mIds = items.filter((i) => i.kind === "manual").map((i) => i.id);
  const [subs, atts, grades] = await Promise.all([
    aIds.length ? prisma.submission.findMany({ where: { assignmentId: { in: aIds }, studentId: { in: studentIds } }, orderBy: { attempt: "asc" } }) : [],
    qIds.length ? prisma.quizAttempt.findMany({ where: { quizId: { in: qIds }, studentId: { in: studentIds }, status: { not: "in_progress" } } }) : [],
    mIds.length ? prisma.manualGrade.findMany({ where: { itemId: { in: mIds }, studentId: { in: studentIds } } }) : [],
  ]);
  const latest = new Map<string, (typeof subs)[number]>();
  for (const s of subs) latest.set(`${s.assignmentId}:${s.studentId}`, s); // الأحدث (ترتيب تصاعدي فآخر واحد يكسب)
  const best = new Map<string, Prisma.Decimal>();
  for (const a of atts) { const k = `${a.quizId}:${a.studentId}`; const sc = a.score ?? ZERO; if (!best.has(k) || sc.gt(best.get(k)!)) best.set(k, sc); }
  const manual = new Map(grades.map((g) => [`${g.itemId}:${g.studentId}`, g.score]));
  const manualPub = new Map((await prisma.manualGradeItem.findMany({ where: { id: { in: mIds } }, select: { id: true, publishedAt: true } })).map((m) => [m.id, m.publishedAt]));
  for (const sid of studentIds) {
    const row = out.get(sid)!;
    for (const it of items) {
      let cell: Cell;
      if (it.kind === "assignment") {
        const s = latest.get(`${it.id}:${sid}`);
        if (!s) cell = { score: null, status: it.dueAt && it.dueAt < now ? "missing" : "pending" };
        else if (!s.gradedAt) cell = { score: null, status: "submitted", late: s.late };
        else if (released && !s.returnedAt) cell = { score: null, status: "not_released", late: s.late };
        else cell = { score: s.score, status: "graded", late: s.late };
      } else if (it.kind === "quiz") {
        const sc = best.get(`${it.id}:${sid}`);
        cell = sc === undefined ? { score: null, status: it.dueAt && it.dueAt < now ? "missing" : "pending" } : { score: sc, status: "graded" };
      } else {
        const sc = manual.get(`${it.id}:${sid}`);
        cell = sc === undefined || (released && !manualPub.get(it.id)) ? { score: null, status: "pending" } : { score: sc, status: "graded" };
      }
      row.set(it.key, cell);
    }
  }
  return out;
}

export type Category = { id: string; name: string; weightPercent: Prisma.Decimal };
// الإجمالي: كل فئة = مجموع درجاتها ÷ مجموع نهاياتها (للعناصر اللي اتصحّحت بس)، والفئات بتتوزّن بأوزانها.
// أوزان فئات مفيهاش درجات لسه بتطلع من الحساب ويتعاد توزيعها على الباقي. العناصر من غير فئة بتتجمّع في فئة افتراضية
// وزنها الباقي من 100 (لو الأوزان أقل من 100). لو مفيش فئات خالص: مجموع الدرجات ÷ مجموع النهايات.
export function totals(items: Item[], cats: Category[], cells: Map<string, Cell>) {
  const scored = items.filter((i) => cells.get(i.key)?.score != null);
  const sumBy = (list: Item[]) => list.reduce((a, i) => ({ s: a.s.add(cells.get(i.key)!.score!), m: a.m.add(i.max) }), { s: ZERO, m: ZERO });
  const pct = (a: { s: Prisma.Decimal; m: Prisma.Decimal }) => (a.m.isZero() ? null : a.s.div(a.m).mul(100));
  const byCategory = cats.map((c) => ({ id: c.id, name: c.name, weight: c.weightPercent, percent: pct(sumBy(scored.filter((i) => i.categoryId === c.id))) }));
  let total: Prisma.Decimal | null;
  if (!cats.length) total = pct(sumBy(scored));
  else {
    const explicit = cats.reduce((a, c) => a.add(c.weightPercent), ZERO);
    const rest = Prisma.Decimal.max(ZERO, D(100).sub(explicit));
    const parts = byCategory.filter((c) => c.percent !== null).map((c) => ({ w: c.weight, p: c.percent! }));
    const other = pct(sumBy(scored.filter((i) => !i.categoryId || !cats.some((c) => c.id === i.categoryId))));
    if (other !== null && rest.gt(0)) parts.push({ w: rest, p: other });
    const wsum = parts.reduce((a, x) => a.add(x.w), ZERO);
    total = wsum.isZero() ? null : parts.reduce((a, x) => a.add(x.p.mul(x.w)), ZERO).div(wsum);
  }
  return { percent: total ? total.toDecimalPlaces(2) : null, byCategory: byCategory.map((c) => ({ id: c.id, name: c.name, weightPercent: c.weight.toFixed(2), percent: c.percent ? c.percent.toDecimalPlaces(2).toFixed(2) : null })), gradedItems: scored.length, totalItems: items.length };
}
