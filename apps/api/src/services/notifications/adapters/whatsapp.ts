import crypto from "node:crypto";
import type { NotificationProvider, SendResult } from "../providers";
import { type Deps, httpFailure, netError, permanent, TIMEOUT_MS } from "./common";

export const WHATSAPP_ENV = ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"];
const GRAPH = "https://graph.facebook.com/v20.0";
// أكواد Meta اللي معناها رقم مش واتساب أو مرفوض أو قالب غير معتمد: دائمة
const PERMANENT = new Set([131026, 131047, 131051, 132000, 132001, 132005, 132007, 132012, 133010]);

// واتساب Cloud API. الرسائل الأولى خارج نافذة الـ24 ساعة لازم تكون قالب معتمد من Meta
// فيه متغيرين: {{1}} العنوان و{{2}} النص. اسم القالب ولغاته من إعدادات المنصة.
export function createWhatsappProvider(d: Deps): NotificationProvider {
  return {
    name: "whatsapp_cloud",
    async send(i): Promise<SendResult> {
      const cfg = d.config.whatsapp ?? {};
      if (!cfg.templateName) return permanent("missing_template_name");
      const lang = (i.locale === "en" ? cfg.languages?.en : cfg.languages?.ar) ?? i.locale;
      const to = i.to[0]!.replace(/[^\d]/g, "");
      try {
        const res = await d.fetch(`${GRAPH}/${d.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
          method: "POST", signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: { authorization: `Bearer ${d.env.WHATSAPP_TOKEN}`, "content-type": "application/json" },
          body: JSON.stringify({ messaging_product: "whatsapp", to, type: "template", template: { name: cfg.templateName, language: { code: lang }, components: [{ type: "body", parameters: [{ type: "text", text: i.title }, { type: "text", text: i.body.replace(/\s*\n\s*/g, " ") }] }] } }),
        });
        const data: any = await res.json().catch(() => ({}));
        const id = data.messages?.[0]?.id;
        if (res.ok && id) return { ok: true, providerMessageId: id };
        if (PERMANENT.has(Number(data.error?.code))) return permanent(`whatsapp_${data.error.code}:${data.error.message ?? ""}`);
        return httpFailure(res.status, `${data.error?.code ?? ""} ${data.error?.message ?? ""}`.trim());
      } catch (e) { return netError(e); }
    },
  };
}

// توقيع ويب هوك Meta: X-Hub-Signature-256 = sha256=HMAC(appSecret, rawBody)
export function verifyWhatsappSignature(appSecret: string, rawBody: string, header: string | undefined) {
  if (!header?.startsWith("sha256=")) return false;
  const expected = Buffer.from("sha256=" + crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex"));
  const got = Buffer.from(header);
  return expected.length === got.length && crypto.timingSafeEqual(expected, got);
}
// الإيصالات من جسم الويب هوك: statuses[{id, status: sent|delivered|read|failed, errors}]
export function whatsappStatuses(payload: any): { id: string; status: "delivered" | "read" | "failed"; error?: string }[] {
  const out: { id: string; status: "delivered" | "read" | "failed"; error?: string }[] = [];
  for (const e of payload?.entry ?? []) for (const c of e.changes ?? []) for (const s of c.value?.statuses ?? []) {
    if (s.status === "delivered" || s.status === "read") out.push({ id: s.id, status: s.status });
    else if (s.status === "failed") out.push({ id: s.id, status: "failed", error: s.errors?.[0]?.title ?? "failed" });
  }
  return out;
}
