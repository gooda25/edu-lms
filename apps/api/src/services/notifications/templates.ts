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

registerTemplate<{ link: string }>("account.password_reset", {
  category: "account",
  inApp: false,
  render: (d, l) => ({
    title: t("إعادة تعيين كلمة المرور", "Reset your password", l),
    body: t(`لإعادة تعيين كلمة المرور افتح الرابط التالي. الرابط صالح لمدة ساعة:\n${d.link}\nإذا لم تطلب ذلك فتجاهل هذه الرسالة.`, `Open the link below to reset your password. It is valid for one hour:\n${d.link}\nIf you did not request this, ignore this message.`, l),
  }),
});
