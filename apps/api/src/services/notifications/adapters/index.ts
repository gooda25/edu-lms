import { effectiveEnv } from "../../../core/secrets";
import { getSetting } from "../../../core/settings";
import { clearProviders, EXTERNAL_CHANNELS, getProvider, logProvider, setProvider, type Channel, type NotificationProvider } from "../providers";
import type { Deps, Env, FetchLike, ProviderConfig } from "./common";
import { createExpoProvider, EXPO_ENV } from "./expo";
import { createSmtpProvider, SMTP_ENV } from "./smtp";
import { createTwilioProvider, TWILIO_ENV } from "./twilio";
import { createWhatsappProvider, WHATSAPP_ENV } from "./whatsapp";

// المزوّدون الجاهزون. كلهم مقفولين لحد ما المالك يختار المزوّد من إعدادات المنصة (notifications.providers)
// ويتحط السر في متغيرات البيئة (Coolify). مفيش مزوّد بيشتغل من غير الاتنين.
export type ProviderDef = { id: string; channel: Channel; label: string; env: string[]; settings: string[]; build: (d: Deps) => NotificationProvider };
export const PROVIDERS: ProviderDef[] = [
  { id: "smtp", channel: "email", label: "SMTP (أي مزوّد بريد)", env: SMTP_ENV, settings: ["notifications.providerConfig.email.from"], build: createSmtpProvider },
  { id: "twilio", channel: "sms", label: "Twilio SMS", env: TWILIO_ENV, settings: ["notifications.providerConfig.sms.from أو messagingServiceSid"], build: createTwilioProvider },
  { id: "expo", channel: "push", label: "Expo Push", env: EXPO_ENV, settings: [], build: createExpoProvider },
  { id: "whatsapp_cloud", channel: "whatsapp", label: "WhatsApp Cloud API", env: WHATSAPP_ENV, settings: ["notifications.providerConfig.whatsapp.templateName"], build: createWhatsappProvider },
];

export type Selection = Partial<Record<Channel, string>>;
const present = (env: Env, names: string[]) => names.filter((n) => !env[n]);

async function readConfig() {
  return {
    selection: await getSetting<Selection>("notifications.providers", {}),
    config: await getSetting<ProviderConfig>("notifications.providerConfig", {}),
  };
}

// بيركّب المزوّدين المختارين اللي أسرارهم موجودة. بيتنده وقت التشغيل وبعد أي تعديل في الإعدادات.
export async function configureProviders(opts: { env?: Env; fetch?: FetchLike } = {}) {
  const env = opts.env ?? (await effectiveEnv());
  const f = opts.fetch ?? (globalThis.fetch as FetchLike);
  const { selection, config } = await readConfig();
  clearProviders();
  const active: Record<string, string> = {};
  for (const ch of EXTERNAL_CHANNELS) {
    const def = PROVIDERS.find((p) => p.channel === ch && p.id === selection[ch]);
    if (def && !present(env, def.env).length) { setProvider(ch, def.build({ env, fetch: f, config })); active[ch] = def.id; }
  }
  // مزوّد اللوج للتطوير بس (بيكتب في اللوج ومبيبعتش حاجة)
  if (env.NOTIFICATIONS_PROVIDER === "log") for (const ch of EXTERNAL_CHANNELS) if (!getProvider(ch)) setProvider(ch, logProvider());
  return active;
}

// حالة كل قناة للوحة المالك (من غير أي سر): المختار، هل جاهز، وإيه الناقص
export async function providerStatus(envIn?: Env) {
  const env = envIn ?? (await effectiveEnv());
  const { selection, config } = await readConfig();
  return EXTERNAL_CHANNELS.map((ch) => {
    const options = PROVIDERS.filter((p) => p.channel === ch);
    const sel = options.find((p) => p.id === selection[ch]) ?? null;
    const missingEnv = sel ? present(env, sel.env) : [];
    return {
      channel: ch, selected: sel?.id ?? null, options: options.map((o) => ({ id: o.id, label: o.label, env: o.env, settings: o.settings })),
      configured: !!sel && !missingEnv.length && !!getProvider(ch), missingEnv, providerConfig: (config as Record<string, unknown>)[ch === "push" ? "push" : ch === "sms" ? "sms" : ch === "email" ? "email" : "whatsapp"] ?? null,
    };
  });
}
