import { t, type Locale } from "@lms/shared";

// finance بيستخدمه SMS (فواتير وأقساط). بيحترم الكتم والموافقة وساعات الهدوء زي academic.
export type Category = "account" | "academic" | "announcement" | "finance";
export const CATEGORIES: Category[] = ["account", "academic", "announcement", "finance"];
export const MUTABLE_CATEGORIES = CATEGORIES.filter((c) => c !== "account");

export type TemplateDef<D = any> = { category: Category; inApp: boolean; render: (data: D, locale: Locale) => { title: string; body: string } };

// القوالب مسجّلة بالنوع (type) في registry مش مدمجة: كل منتج يضيف أنواعه (SMS: invoice.due ...)
const registry = new Map<string, TemplateDef>();
export function registerTemplate<D>(type: string, def: TemplateDef<D>) {
  if (!/^[a-z_]+\.[a-z_]+$/.test(type)) throw new Error(`template type must be <entity>.<action>: ${type}`);
  registry.set(type, def);
}
export function renderTemplate(type: string, data: unknown, locale: Locale) {
  const d = registry.get(type);
  if (!d) throw new Error(`unknown notification template: ${type}`);
  return { category: d.category, inApp: d.inApp, ...d.render(data, locale) };
}
export const hasTemplate = (type: string) => registry.has(type);

registerTemplate<{ link: string; days: number }>("account.invite", {
  category: "account",
  inApp: false,
  render: (d, l) => ({
    title: t("دعوة لتفعيل حسابك", "Activate your account", l),
    body: t(`تمت دعوتك للمنصة. افتح الرابط التالي لاختيار كلمة المرور. الرابط صالح لمدة ${d.days} أيام ويعمل مرة واحدة:\n${d.link}`, `You have been invited. Open the link below to choose your password. It is valid for ${d.days} days and works once:\n${d.link}`, l),
  }),
});

registerTemplate<{ link: string }>("account.password_reset", {
  category: "account",
  inApp: false,
  render: (d, l) => ({
    title: t("إعادة تعيين كلمة المرور", "Reset your password", l),
    body: t(`لإعادة تعيين كلمة المرور افتح الرابط التالي. الرابط صالح لمدة ساعة:\n${d.link}\nإذا لم تطلب ذلك فتجاهل هذه الرسالة.`, `Open the link below to reset your password. It is valid for one hour:\n${d.link}\nIf you did not request this, ignore this message.`, l),
  }),
});

registerTemplate<{ lines: string[] }>("digest.weekly", {
  category: "academic",
  inApp: true,
  render: (d, l) => ({ title: t("ملخص الأسبوع", "Your weekly summary", l), body: d.lines.join("\n") }),
});
registerTemplate<{ student: string; title: string; percent: number }>("alert.low_grade", {
  category: "academic",
  inApp: true,
  render: (d, l) => ({ title: t("تنبيه: درجة منخفضة", "Alert: low grade", l), body: t(`حصل ${d.student} على ${d.percent}% في «${d.title}».`, `${d.student} scored ${d.percent}% on "${d.title}".`, l) }),
});
registerTemplate<{ student: string; title: string }>("alert.missed_deadline", {
  category: "academic",
  inApp: true,
  render: (d, l) => ({ title: t("تنبيه: تسليم فائت", "Alert: missed deadline", l), body: t(`لم يسلّم ${d.student} «${d.title}» حتى موعده.`, `${d.student} did not submit "${d.title}" by the deadline.`, l) }),
});

registerTemplate<{ student: string; outcome: string; unit: string }>("promotion.result", {
  category: "academic",
  inApp: true,
  render: (d, l) => ({
    title: t("نتيجة الترقية السنوية", "Annual promotion result", l),
    body: d.outcome === "repeated" ? t(`${d.student}: النتيجة تستلزم إعادة السنة الدراسية.`, `${d.student}: the result requires repeating the year.`, l)
      : d.outcome === "graduated" ? t(`مبروك، تخرّج ${d.student}.`, `Congratulations, ${d.student} has graduated.`, l)
      : t(`مبروك، تمت ترقية ${d.student}${d.unit ? ` إلى ${d.unit}` : ""}.`, `Congratulations, ${d.student} was promoted${d.unit ? ` to ${d.unit}` : ""}.`, l),
  }),
});
