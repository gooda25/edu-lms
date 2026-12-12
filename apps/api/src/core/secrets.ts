import crypto from "node:crypto";
import { prisma } from "./db";

/**
 * أسرار المزوّدين من لوحة المالك. الترتيب: قيمة محفوظة (مشفّرة) ← متغير بيئة ← لا شيء.
 * التشفير AES-256-GCM بمفتاح SECRETS_KEY (32 بايت base64) من Coolify. من غيره الحفظ مقفول.
 * لو المفتاح ضاع أو اتغيّر والقيمة المحفوظة ماتتفكّش: الحالة «غير قابل للفك» والقناة ما تتفعّلش (من غير رجوع للمتغير القديم،
 * عشان ماتشتغلش بسر قديم من غير ما المالك يعرف).
 */
export type SecretGroup = "ai" | "email" | "sms" | "push" | "whatsapp";
export type SecretDef = { name: string; group: SecretGroup; label: string; provider: string };

export const SECRET_DEFS: SecretDef[] = [
  ...[["GROQ_API_KEY", "groq"], ["GEMINI_API_KEY", "gemini"], ["OPENROUTER_API_KEY", "openrouter"], ["CLOUDFLARE_API_TOKEN", "cloudflare"], ["CLOUDFLARE_ACCOUNT_ID", "cloudflare"], ["MISTRAL_API_KEY", "mistral"], ["SCALEWAY_API_KEY", "scaleway"], ["GITHUB_MODELS_TOKEN", "github"], ["SAMBANOVA_API_KEY", "sambanova"], ["NVIDIA_API_KEY", "nvidia"], ["COHERE_API_KEY", "cohere"], ["HUGGINGFACE_TOKEN", "huggingface"], ["CEREBRAS_API_KEY", "cerebras"]].map(([name, provider]) => ({ name: name!, group: "ai" as const, label: name!, provider: provider! })),
  { name: "SMTP_HOST", group: "email", label: "SMTP_HOST", provider: "smtp" }, { name: "SMTP_PORT", group: "email", label: "SMTP_PORT", provider: "smtp" },
  { name: "SMTP_USER", group: "email", label: "SMTP_USER", provider: "smtp" }, { name: "SMTP_PASS", group: "email", label: "SMTP_PASS", provider: "smtp" }, { name: "SMTP_FROM", group: "email", label: "SMTP_FROM", provider: "smtp" },
  { name: "TWILIO_ACCOUNT_SID", group: "sms", label: "TWILIO_ACCOUNT_SID", provider: "twilio" }, { name: "TWILIO_AUTH_TOKEN", group: "sms", label: "TWILIO_AUTH_TOKEN", provider: "twilio" },
  { name: "EXPO_ACCESS_TOKEN", group: "push", label: "EXPO_ACCESS_TOKEN", provider: "expo" },
  { name: "WHATSAPP_TOKEN", group: "whatsapp", label: "WHATSAPP_TOKEN", provider: "whatsapp_cloud" }, { name: "WHATSAPP_PHONE_NUMBER_ID", group: "whatsapp", label: "WHATSAPP_PHONE_NUMBER_ID", provider: "whatsapp_cloud" },
  { name: "WHATSAPP_VERIFY_TOKEN", group: "whatsapp", label: "WHATSAPP_VERIFY_TOKEN", provider: "whatsapp_cloud" }, { name: "WHATSAPP_APP_SECRET", group: "whatsapp", label: "WHATSAPP_APP_SECRET", provider: "whatsapp_cloud" },
];
export const isSecretName = (n: string) => SECRET_DEFS.some((d) => d.name === n);

export const secretsKey = (): Buffer | null => {
  const k = process.env.SECRETS_KEY;
  const b = k ? Buffer.from(k, "base64") : Buffer.alloc(0);
  return b.length === 32 ? b : null;
};
export const secretsLocked = () => secretsKey() === null;

export function sealSecret(plain: string, key: Buffer): string {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `s1.${iv.toString("base64")}.${c.getAuthTag().toString("base64")}.${enc.toString("base64")}`;
}
export function openSecret(blob: string, key: Buffer): string | null {
  try {
    const [v, iv, tag, enc] = blob.split(".");
    if (v !== "s1" || !iv || !tag || !enc) return null;
    const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
  } catch { return null; } // مفتاح غلط أو بيانات اتلعب فيها
}

export type SecretState = "saved" | "env" | "none" | "undecryptable";
export type SecretStatus = { name: string; state: SecretState; last4: string | null; source: "db" | "env" | null };

// أسرار محفوظة بتتقرا من القاعدة كل مرة (قراءة واحدة لكل طلب بالجملة)
async function rows(names: string[]) { return prisma.platformSecret.findMany({ where: { name: { in: names } } }); }

export async function secretValues(names: string[]): Promise<Record<string, string | undefined>> {
  const key = secretsKey(), saved = new Map((await rows(names)).map((r) => [r.name, r]));
  const out: Record<string, string | undefined> = {};
  for (const n of names) {
    const r = saved.get(n);
    if (r) out[n] = key ? openSecret(r.valueEnc, key) ?? undefined : undefined; // محفوظ ومش قابل للفك = مفيش قيمة (من غير رجوع للمتغير)
    else out[n] = process.env[n] || undefined;
  }
  return out;
}
export async function getSecret(name: string): Promise<string | undefined> { return (await secretValues([name]))[name]; }

/** env للمزوّدين: متغيرات العملية مدموجة مع الأسرار الفعّالة (المحفوظ بيكسب). */
export async function effectiveEnv(): Promise<Record<string, string | undefined>> {
  const vals = await secretValues(SECRET_DEFS.map((d) => d.name));
  const saved = new Set((await rows(SECRET_DEFS.map((d) => d.name))).map((r) => r.name));
  const env: Record<string, string | undefined> = { ...process.env };
  for (const d of SECRET_DEFS) env[d.name] = saved.has(d.name) ? vals[d.name] : process.env[d.name];
  return env;
}

export async function secretStatuses(): Promise<SecretStatus[]> {
  const key = secretsKey(), saved = new Map((await rows(SECRET_DEFS.map((d) => d.name))).map((r) => [r.name, r]));
  return SECRET_DEFS.map((d) => {
    const r = saved.get(d.name);
    if (r) return { name: d.name, state: key && openSecret(r.valueEnc, key) !== null ? "saved" : "undecryptable", last4: r.last4, source: "db" } as SecretStatus;
    const e = process.env[d.name];
    return e ? { name: d.name, state: "env", last4: e.slice(-4), source: "env" } : { name: d.name, state: "none", last4: null, source: null };
  });
}

export async function saveSecret(name: string, value: string): Promise<void> {
  const key = secretsKey();
  if (!key) throw new Error("secrets_locked");
  const v = value.trim();
  await prisma.platformSecret.upsert({ where: { name }, create: { name, valueEnc: sealSecret(v, key), last4: v.slice(-4) }, update: { valueEnc: sealSecret(v, key), last4: v.slice(-4) } });
}
export const deleteSecret = (name: string) => prisma.platformSecret.deleteMany({ where: { name } });
