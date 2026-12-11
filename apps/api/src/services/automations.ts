import { Prisma } from "@prisma/client";
import { prisma } from "../core/db";
import { getSetting } from "../core/settings";
import { type Locale, t } from "@lms/shared";
import { nudge, notify } from "./notifications/engine";
import { renderTemplate } from "./notifications/templates";
import { audit } from "../core/audit";
import { isSmsManaged, policyFor, runPromotion } from "./promotion";
import { studentSummary } from "./summary";

// كل الأرقام من إعدادات المنصة (لوحة المالك) ومقفولة افتراضيًا: مفيش رسالة تلقائية تتبعت قبل ما أحمد يفعّلها.
export const AUTOMATION_DEFAULTS = { "digest.weeklyEnabled": false, "digest.weekday": 4, "digest.hour": 18, "alerts.lowGradePercent": 0, "alerts.missedDeadline": false };

// نحجز المفتاح مرة واحدة: لو اتحجز قبل كده (أي عامل تاني) مبنبعتش تاني
async function claim(key: string) {
  try { await prisma.automationRun.create({ data: { key } }); return true; } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return false;
    throw e;
  }
}

// أولياء الأمور اللي موافقين على معالجة بيانات الطالب
async function guardiansOf(orgId: string, studentId: string) {
  const ok = await prisma.consent.findMany({ where: { orgId, studentId, kind: "data_processing", withdrawnAt: null }, select: { guardianId: true } });
  if (!ok.length) return [];
  return prisma.user.findMany({ where: { orgId, status: "active", id: { in: ok.map((c) => c.guardianId) }, guardianOf: { some: { studentId } } }, select: { id: true, locale: true } });
}

const localParts = (now: Date, tz: string) => {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric", hour12: false, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const g = (k: string) => f.find((p) => p.type === k)!.value;
  return { weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(g("weekday")), hour: Number(g("hour")) % 24, date: `${g("year")}-${g("month")}-${g("day")}` };
};
// رقم الأسبوع بتاريخ يوم الأسبوع المضبوط: بيتغيّر مرة كل 7 أيام
const weekKey = (date: string, weekday: number) => { const d = new Date(date + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() - weekday + 7) % 7)); return d.toISOString().slice(0, 10); };

export async function runWeeklyDigests(now = new Date()) {
  if (!(await getSetting<boolean>("digest.weeklyEnabled", false))) return 0;
  const weekday = await getSetting<number>("digest.weekday", 4), hour = await getSetting<number>("digest.hour", 18);
  let sent = 0;
  for (const org of await prisma.organization.findMany({ where: { status: "active" }, select: { id: true, timezone: true } })) {
    const lp = localParts(now, org.timezone);
    if (lp.weekday !== weekday || lp.hour < hour) continue;
    const wk = weekKey(lp.date, weekday);
    const links = await prisma.guardianLink.findMany({ where: { guardian: { orgId: org.id, status: "active" } }, select: { guardianId: true, studentId: true, student: { select: { name: true } }, guardian: { select: { locale: true } } } });
    const byGuardian = new Map<string, typeof links>();
    for (const l of links) byGuardian.set(l.guardianId, [...(byGuardian.get(l.guardianId) ?? []), l]);
    for (const [gid, kids] of byGuardian) {
      const locale = (kids[0]!.guardian.locale === "en" ? "en" : "ar") as Locale;
      const lines: string[] = [];
      for (const k of kids) {
        if (!(await prisma.consent.findFirst({ where: { guardianId: gid, studentId: k.studentId, kind: "data_processing", withdrawnAt: null } }))) continue;
        const s = await studentSummary(org.id, k.studentId, now);
        if (!s.overdue.length && !s.upcoming.length && !s.recentGrades.length) continue;
        lines.push(`${k.student.name}: ` + t(`${s.overdue.length} متأخر، ${s.upcoming.length} قادم، ${s.recentGrades.length} درجة جديدة`, `${s.overdue.length} overdue, ${s.upcoming.length} upcoming, ${s.recentGrades.length} new grades`, locale));
      }
      if (!lines.length || !(await claim(`digest:${gid}:${wk}`))) continue;
      const msg = renderTemplate("digest.weekly", { lines }, locale);
      await notify({ orgId: org.id, recipients: [gid], type: "digest.weekly", category: msg.category, title: msg.title, body: msg.body, inApp: msg.inApp });
      sent++;
    }
  }
  if (sent) nudge();
  return sent;
}

// تنبيهات فورية للأهل: درجة تحت الحد، أو تسليم فات موعده. بتبص على آخر يومين بس.
export async function runAlerts(now = new Date()) {
  const low = await getSetting<number>("alerts.lowGradePercent", 0);
  const missed = await getSetting<boolean>("alerts.missedDeadline", false);
  let sent = 0;
  const day = 864e5;
  const send = async (key: string, orgId: string, studentId: string, type: string, data: (name: string) => object, studentName: string) => {
    for (const g of await guardiansOf(orgId, studentId)) {
      if (!(await claim(`${key}:${g.id}`))) continue;
      const locale = (g.locale === "en" ? "en" : "ar") as Locale;
      const msg = renderTemplate(type, data(studentName), locale);
      await notify({ orgId, recipients: [g.id], type, category: msg.category, title: msg.title, body: msg.body, inApp: msg.inApp });
      sent++;
    }
  };
  if (low > 0) {
    const subs = await prisma.submission.findMany({ where: { returnedAt: { gte: new Date(+now - 2 * day) }, score: { not: null } }, select: { id: true, orgId: true, studentId: true, score: true, student: { select: { name: true } }, assignment: { select: { title: true, maxPoints: true } } } });
    for (const s of subs) {
      const pct = Math.round((Number(s.score) / Number(s.assignment.maxPoints)) * 1000) / 10;
      if (Number(s.assignment.maxPoints) > 0 && pct < low) await send(`low:${s.id}`, s.orgId, s.studentId, "alert.low_grade", (n) => ({ student: n, title: s.assignment.title, percent: pct }), s.student.name);
    }
  }
  if (missed) {
    const due = await prisma.assignment.findMany({ where: { publishedAt: { not: null }, dueAt: { lt: new Date(+now - 3600e3), gte: new Date(+now - 2 * day) } }, select: { id: true, orgId: true, sectionId: true, title: true } });
    for (const a of due) {
      const enr = await prisma.enrollment.findMany({ where: { sectionId: a.sectionId, status: "active", student: { submissions: { none: { assignmentId: a.id } } } }, select: { studentId: true, student: { select: { name: true } } } });
      for (const e of enr) await send(`missed:${a.id}:${e.studentId}`, a.orgId, e.studentId, "alert.missed_deadline", (n) => ({ student: n, title: a.title }), e.student.name);
    }
  }
  if (sent) nudge();
  return sent;
}

// الترقية السنوية التلقائية: لكل مؤسسة (مش مربوطة بـSMS) آخر سنة دراسية خلصت. بتترقّى الناجحين اللي نتايجهم اتقفلت،
// وبتسيب الباقي (ناقص، محتاج وحدة) للمدير. محاولة كل أسبوع لحد ما يخلص الباقي.
export async function runPromotions(now = new Date()) {
  let total = 0;
  for (const org of await prisma.organization.findMany({ where: { status: "active" }, select: { id: true, timezone: true } })) {
    if ((await isSmsManaged(org.id)) || !(await policyFor(org.id)).auto) continue; // مع SMS هو اللي بيرقّي
    const today = localParts(now, org.timezone).date;
    const year = await prisma.academicYear.findFirst({ where: { orgId: org.id, endsOn: { lt: new Date(today + "T00:00:00Z") } }, orderBy: { endsOn: "desc" } });
    if (!year) continue;
    const wk = weekKey(today, 0);
    if (!(await claim(`promotion:${org.id}:${year.id}:${wk}`))) continue;
    const r = await runPromotion(org.id, year.id, { mode: "auto", now });
    if (r.processed || Object.keys(r.counts).length) {
      await audit(null, { action: "promotion.auto_run", orgId: org.id, targetType: "AcademicYear", targetId: year.id, actorType: "system", meta: { ...r.counts, processed: r.processed } });
      total += r.processed;
    }
  }
  return total;
}

export async function runAutomations(now = new Date()) {
  return { digests: await runWeeklyDigests(now), alerts: await runAlerts(now), promotions: await runPromotions(now) };
}
