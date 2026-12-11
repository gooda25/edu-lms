// مزوّدو القنوات الخارجية. المزوّد الفعلي (بريد، SMS، push، واتساب) بيتسجّل هنا لما أحمد يختار الحساب.
// لحد ذلك أي قناة من غير مزوّد بتفشل بصراحة (provider_not_configured) وبتتحوّل لقناة بديلة.
// النوع وسجل المزوّدين من النواة المشتركة (packages/core)، فمزوّد واحد يخدم LMS وSMS بنفس الواجهة.
import { EXTERNAL_CHANNELS as CORE_EXTERNAL, NOTIFICATION_CHANNELS, getProvider, setProvider, type NotificationChannel, type NotificationProvider, type SendRequest, type SendResult } from "@lms/core";

export type Channel = NotificationChannel;
export type SendInput = SendRequest;
export type { NotificationProvider, SendResult };
export const EXTERNAL_CHANNELS: Channel[] = [...CORE_EXTERNAL];
export { getProvider, setProvider };
export const clearProviders = () => { for (const c of NOTIFICATION_CHANNELS) setProvider(c, null); };

// مزوّد تطوير بيكتب في اللوج بس، ومبيأكدش وصول (sent فقط)
export const logProvider = (name = "log"): NotificationProvider => ({
  name,
  async send(i) {
    console.log(`[notify:${i.channel}] -> ${i.to.join(",")} | ${i.title}`);
    return { ok: true, providerMessageId: `${name}-${i.deliveryId}` };
  },
});
