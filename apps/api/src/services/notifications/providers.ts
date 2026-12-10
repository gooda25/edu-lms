// مزوّدو القنوات الخارجية. المزوّد الفعلي (بريد، SMS، push، واتساب) بيتسجّل هنا لما أحمد يختار الحساب.
// لحد ذلك أي قناة من غير مزوّد بتفشل بصراحة (provider_not_configured) وبتتحوّل لقناة بديلة.
export type Channel = "in_app" | "push" | "email" | "sms" | "whatsapp";
export const EXTERNAL_CHANNELS: Channel[] = ["push", "email", "sms", "whatsapp"];

export type SendInput = {
  channel: Channel;
  // email: العنوان، sms/whatsapp: الرقم، push: رموز الأجهزة
  to: string[];
  title: string;
  body: string;
  locale: string;
  notificationId: string;
  deliveryId: string;
};
export type SendResult =
  | { ok: true; providerMessageId: string; delivered?: boolean }
  | { ok: false; permanent: boolean; error: string };

export interface NotificationProvider {
  name: string;
  send(input: SendInput): Promise<SendResult>;
}

const registry = new Map<Channel, NotificationProvider>();
export const setProvider = (channel: Channel, p: NotificationProvider | null) => (p ? registry.set(channel, p) : registry.delete(channel));
export const getProvider = (channel: Channel) => registry.get(channel);
export const clearProviders = () => registry.clear();

// مزوّد تطوير بيكتب في اللوج بس، ومبيأكدش وصول (sent فقط)
export const logProvider = (name = "log"): NotificationProvider => ({
  name,
  async send(i) {
    console.log(`[notify:${i.channel}] -> ${i.to.join(",")} | ${i.title}`);
    return { ok: true, providerMessageId: `${name}-${i.deliveryId}` };
  },
});
