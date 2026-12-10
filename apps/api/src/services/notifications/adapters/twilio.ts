import crypto from "node:crypto";
import type { NotificationProvider, SendResult } from "../providers";
import { type Deps, httpFailure, netError, permanent, TIMEOUT_MS } from "./common";

export const TWILIO_ENV = ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"];
// أكواد Twilio اللي معناها إن الرقم نفسه مش صالح أو مرفوض: مفيش فايدة من إعادة المحاولة
const PERMANENT_CODES = new Set([21211, 21214, 21217, 21408, 21610, 21612, 21614, 63016]);

export function createTwilioProvider(d: Deps): NotificationProvider {
  const sid = d.env.TWILIO_ACCOUNT_SID!, token = d.env.TWILIO_AUTH_TOKEN!;
  return {
    name: "twilio",
    async send(i): Promise<SendResult> {
      const cfg = d.config.sms ?? {};
      if (!cfg.from && !cfg.messagingServiceSid) return permanent("missing_sender");
      const to = i.to[0]!; // رقم واحد لكل رسالة نصية
      const form = new URLSearchParams({ To: to, Body: `${i.title}\n${i.body}` });
      if (cfg.messagingServiceSid) form.set("MessagingServiceSid", cfg.messagingServiceSid); else form.set("From", cfg.from!);
      if (d.env.PUBLIC_API_URL) form.set("StatusCallback", `${d.env.PUBLIC_API_URL}/api/notifications/callbacks/twilio`);
      try {
        const res = await d.fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
          method: "POST", body: form, signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: { authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64"), "content-type": "application/x-www-form-urlencoded" },
        });
        const data: any = await res.json().catch(() => ({}));
        if (res.ok && data.sid) return { ok: true, providerMessageId: data.sid };
        if (PERMANENT_CODES.has(Number(data.code))) return permanent(`twilio_${data.code}:${data.message ?? ""}`);
        return httpFailure(res.status, `${data.code ?? ""} ${data.message ?? ""}`.trim());
      } catch (e) { return netError(e); }
    },
  };
}

// توقيع Twilio: Base64(HMAC-SHA1(authToken, fullUrl + كل الحقول مرتبة أبجديًا مدموجة اسم+قيمة))
export function twilioSignature(authToken: string, url: string, params: Record<string, string>) {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  return crypto.createHmac("sha1", authToken).update(data).digest("base64");
}
export function verifyTwilio(authToken: string, url: string, params: Record<string, string>, signature: string | undefined) {
  if (!signature) return false;
  const a = Buffer.from(twilioSignature(authToken, url, params)), b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// حالة Twilio → حالتنا. queued/sent/sending مش بتغيّر حاجة (إحنا بالفعل «أُرسلت»).
export function mapTwilioStatus(s: string): "delivered" | "failed" | "read" | null {
  if (s === "delivered") return "delivered";
  if (s === "read") return "read";
  if (s === "undelivered" || s === "failed") return "failed";
  return null;
}
