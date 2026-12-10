import type { Request } from "express";

// ترقيم موحد (NAMING.md): take وskip، والرد { total, items }
export function paging(req: Request, defTake = 50, maxTake = 200) {
  const take = Math.min(maxTake, Math.max(1, Number(req.query.take) || defTake));
  const skip = Math.max(0, Number(req.query.skip) || 0);
  return { take, skip };
}
export const listOf = <T>(items: T[], total = items.length) => ({ total, items });

// تواريخ من غير وقت (تاريخ الميلاد، بداية السنة) بصيغة YYYY-MM-DD حسب NAMING.md
export const dateOnly = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
