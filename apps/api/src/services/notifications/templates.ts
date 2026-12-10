import { t, type Locale } from "@lms/shared";

export type Category = "account" | "academic" | "announcement";

// قوالب الرسائل (عربي وإنجليزي). رسائل الإعلانات نصها من المرسِل.
export const TEMPLATES = {
  "account.password_reset": {
    category: "account" as Category,
    inApp: false,
    render: (d: { link: string }, l: Locale) => ({
      title: t("إعادة تعيين كلمة المرور", "Reset your password", l),
      body: t(`لإعادة تعيين كلمة المرور افتح الرابط التالي. الرابط صالح لمدة ساعة:\n${d.link}\nإذا لم تطلب ذلك فتجاهل هذه الرسالة.`, `Open the link below to reset your password. It is valid for one hour:\n${d.link}\nIf you did not request this, ignore this message.`, l),
    }),
  },
} as const;
export type TemplateType = keyof typeof TEMPLATES;
