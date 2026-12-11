import dns from "node:dns/promises";
import net from "node:net";
import { isProd } from "./config";

// عنوان التسليم لازم http/https، وفي الإنتاج https بس وبدون عناوين داخلية (حماية من SSRF والوصول لبيانات السحابة)
const privateV4 = (ip: string) => {
  const [a, b] = ip.split(".").map(Number) as [number, number];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
};
export const isPrivateIp = (ip: string) => {
  if (net.isIPv4(ip)) return privateV4(ip);
  const x = ip.toLowerCase();
  if (x === "::1" || x === "::" || x.startsWith("fe80") || x.startsWith("fc") || x.startsWith("fd")) return true;
  const m = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  return m ? privateV4(m[1]!) : false;
};

export function webhookUrlProblem(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return "invalid_url"; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "invalid_protocol";
  if (!isProd()) return null;
  if (u.protocol !== "https:") return "https_required";
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".localhost")) return "internal_host";
  if (net.isIP(h.replace(/^\[|\]$/g, "")) && isPrivateIp(h.replace(/^\[|\]$/g, ""))) return "internal_host";
  return null;
}

// قبل الإرسال الفعلي في الإنتاج بنحلّ الاسم ونتأكد إنه مش بيشاور على عنوان داخلي (DNS rebinding)
export async function assertSafeWebhookUrl(raw: string): Promise<void> {
  const p = webhookUrlProblem(raw);
  if (p) throw new Error(p);
  if (!isProd()) return;
  const host = new URL(raw).hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) return;
  const addrs = await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error("internal_host");
}
