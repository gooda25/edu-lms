// تشابه نصوص التسليمات داخل نفس التكليف: تطابق مقاطع من 4 كلمات (shingles).
// بيطلّع إشارة للمعلم يراجعها بنفسه، مش حكم بالانتحال: نص قصير أو إجابة متوقعة هتتشابه طبيعي.
const norm = (s: string) => s.toLowerCase().normalize("NFKC")
  .replace(/[ً-ٰٟـ]/g, "") // تشكيل وتطويل
  .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
  .replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);

export function shingles(text: string, n = 4): Set<string> {
  const w = norm(text); const out = new Set<string>();
  if (w.length < n) return out; // أقصر من مقطع واحد: مفيش إشارة موثوقة
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return out;
}

/** نسبة المقاطع المشتركة من المقاطع الأقل عددًا (بتكتشف النسخ الجزئي أحسن من Jaccard). */
export function overlapPercent(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let common = 0; const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const x of small) if (big.has(x)) common++;
  return Math.round((common / small.size) * 100);
}

export function similarityReport(items: { id: string; studentId: string; text: string | null }[]) {
  const sh = items.map((i) => ({ i, s: shingles(i.text ?? "") }));
  return sh.map(({ i, s }) => {
    let best = { percent: 0, otherStudentId: null as string | null };
    for (const o of sh) {
      if (o.i.studentId === i.studentId) continue;
      const p = overlapPercent(s, o.s);
      if (p > best.percent) best = { percent: p, otherStudentId: o.i.studentId };
    }
    return { submissionId: i.id, studentId: i.studentId, percent: best.percent, otherStudentId: best.otherStudentId, checked: s.size > 0 };
  });
}
