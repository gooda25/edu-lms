import nodemailer, { type Transporter } from "nodemailer";
import type { NotificationProvider, SendResult } from "../providers";
import { type Deps, permanent, transient } from "./common";

export const SMTP_ENV = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"];

// بريد عن طريق أي مزوّد SMTP (SES، Mailgun، Gmail Workspace...). SMTP مبيرجّعش إيصال وصول،
// فالحالة بتفضل «أُرسلت». ارتداد البريد بييجي من مزوّد محدد بعدين (ويب هوك)، ومحتاج المزوّد المختار.
export function createSmtpProvider(d: Deps, transport?: Transporter): NotificationProvider {
  const tr = transport ?? nodemailer.createTransport({
    host: d.env.SMTP_HOST, port: Number(d.env.SMTP_PORT), secure: d.env.SMTP_SECURE === "true" || d.env.SMTP_PORT === "465",
    auth: { user: d.env.SMTP_USER, pass: d.env.SMTP_PASS }, connectionTimeout: 10000, socketTimeout: 15000,
  });
  return {
    name: "smtp",
    async send(i): Promise<SendResult> {
      const from = d.config.email?.from ?? d.env.SMTP_FROM;
      if (!from) return permanent("missing_from_address");
      try {
        const info = await tr.sendMail({ from, to: i.to.join(","), subject: i.title, text: i.body, headers: { "X-Notification-Id": i.notificationId }, lang: i.locale } as any);
        const rejected = (info.rejected as unknown[] | undefined) ?? [];
        if (rejected.length && rejected.length >= i.to.length) return permanent("recipient_rejected");
        return { ok: true, providerMessageId: String(info.messageId) };
      } catch (e: any) {
        // 5xx من خادم البريد (صندوق غير موجود، رفض) = دائم. باقي الأخطاء (4xx، مهلة، اتصال) = مؤقت.
        const code = Number(e?.responseCode);
        if ((code >= 500 && code < 600) || e?.code === "EENVELOPE") return permanent(`smtp_${code || e.code}:${e.message}`);
        return transient(`smtp:${e?.message ?? "error"}`);
      }
    },
  };
}
