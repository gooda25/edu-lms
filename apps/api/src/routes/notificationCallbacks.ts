import { getSecret } from "../core/secrets";
import express, { Router } from "express";
import { HttpError } from "../core/middleware";
import { recordReceipt } from "../services/notifications/engine";
import { mapTwilioStatus, verifyTwilio } from "../services/notifications/adapters/twilio";
import { verifyWhatsappSignature, whatsappStatuses } from "../services/notifications/adapters/whatsapp";

// إيصالات التسليم من المزوّدين. مفيش هوية مستخدم هنا: الأمان بالتوقيع بس. أي توقيع غلط = 401 ومفيش تأثير.
export const callbacksRouter = Router();
const wrap = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any, next: any) => fn(req, res).catch(next);
const bad = () => new HttpError(401, "bad_signature", "التوقيع غير صحيح", "Bad signature");

// Twilio: x-www-form-urlencoded. التوقيع على العنوان الكامل (PUBLIC_API_URL) مع الحقول.
callbacksRouter.post("/twilio", express.urlencoded({ extended: false, limit: "100kb" }), wrap(async (req, res) => {
  const token = await getSecret("TWILIO_AUTH_TOKEN"), base = process.env.PUBLIC_API_URL;
  if (!token || !base) throw new HttpError(404, "not_configured", "غير مفعّل", "Not configured");
  const params = Object.fromEntries(Object.entries(req.body as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
  if (!verifyTwilio(token, `${base}${req.originalUrl.split("?")[0]}`, params, req.header("x-twilio-signature"))) throw bad();
  const status = mapTwilioStatus(params.MessageStatus ?? "");
  if (status && params.MessageSid) await recordReceipt({ provider: "twilio", providerMessageId: params.MessageSid, status, error: params.ErrorCode ? `twilio_${params.ErrorCode}` : undefined });
  res.json({ ok: true });
}));

// واتساب: GET للتحقق من الربط (مرة واحدة عند التسجيل)، وPOST للإيصالات بتوقيع sha256 على الجسم الخام.
callbacksRouter.get("/whatsapp", wrap(async (req, res) => {
  const verify = await getSecret("WHATSAPP_VERIFY_TOKEN");
  if (verify && req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === verify) return res.status(200).send(String(req.query["hub.challenge"] ?? ""));
  res.status(403).json({ error: { code: "forbidden", ar: "غير مسموح", en: "Forbidden" } });
}));
callbacksRouter.post("/whatsapp", wrap(async (req, res) => {
  const secret = await getSecret("WHATSAPP_APP_SECRET");
  if (!secret) throw new HttpError(404, "not_configured", "غير مفعّل", "Not configured");
  if (!verifyWhatsappSignature(secret, req.rawBody ?? "", req.header("x-hub-signature-256"))) throw bad();
  for (const s of whatsappStatuses(req.body)) await recordReceipt({ provider: "whatsapp_cloud", providerMessageId: s.id, status: s.status, error: s.error });
  res.json({ ok: true });
}));
