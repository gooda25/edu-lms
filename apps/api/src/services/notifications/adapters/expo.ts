import { prisma } from "../../../core/db";
import { recordReceipt } from "../engine";
import type { NotificationProvider, SendResult } from "../providers";
import { type Deps, type FetchLike, httpFailure, netError, permanent, TIMEOUT_MS, transient } from "./common";

export const EXPO_ENV: string[] = []; // مفيش سر إجباري: EXPO_ACCESS_TOKEN اختياري (أمان إضافي)
const URL_SEND = "https://exp.host/--/api/v2/push/send";
const URL_RECEIPTS = "https://exp.host/--/api/v2/push/getReceipts";

const headers = (d: { env: Record<string, string | undefined> }) => ({
  "content-type": "application/json", accept: "application/json",
  ...(d.env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${d.env.EXPO_ACCESS_TOKEN}` } : {}),
});

// إشعارات الجهاز عن طريق Expo Push (مجاني، ومناسب لتطبيق Expo). التذكرة بتتحوّل لإيصال بعد حوالي 15 دقيقة.
export function createExpoProvider(d: Deps): NotificationProvider {
  return {
    name: "expo",
    async send(i): Promise<SendResult> {
      const ids: string[] = [];
      const dead: string[] = [];
      let lastErr: SendResult | null = null;
      try {
        for (let k = 0; k < i.to.length; k += 100) {
          const chunk = i.to.slice(k, k + 100);
          const res = await d.fetch(URL_SEND, { method: "POST", headers: headers(d), signal: AbortSignal.timeout(TIMEOUT_MS), body: JSON.stringify(chunk.map((to) => ({ to, title: i.title, body: i.body, sound: "default", data: { notificationId: i.notificationId } }))) });
          if (!res.ok) { lastErr = httpFailure(res.status, "expo_send"); continue; }
          const data: any = await res.json().catch(() => ({}));
          (data.data ?? []).forEach((t: any, idx: number) => {
            if (t.status === "ok" && t.id) ids.push(t.id);
            else if (t.details?.error === "DeviceNotRegistered") dead.push(chunk[idx]!);
            else lastErr = transient(`expo:${t.message ?? "error"}`);
          });
        }
      } catch (e) { return netError(e); }
      // جهاز اتلغى تسجيله: بنشيله عشان منحاولش عليه تاني
      if (dead.length) await prisma.pushDevice.deleteMany({ where: { token: { in: dead } } });
      if (ids.length) return { ok: true, providerMessageId: ids.join(",") };
      return dead.length && !lastErr ? permanent("device_not_registered") : lastErr ?? transient("expo:no_tickets");
    },
  };
}

// استعلام إيصالات Expo: ok = وصلت للجهاز (APNs/FCM قبلتها). بتتنده من العامل بعد كل دورة.
export async function pollExpoReceipts(fetchImpl: FetchLike, env: Record<string, string | undefined>, now = new Date()) {
  const rows = await prisma.notificationDelivery.findMany({ where: { provider: "expo", status: "sent", sentAt: { gt: new Date(now.getTime() - 24 * 3600e3), lt: new Date(now.getTime() - 60e3) } }, take: 300, select: { providerMessageId: true } });
  const ids = rows.flatMap((r) => (r.providerMessageId ?? "").split(",")).filter(Boolean);
  if (!ids.length) return { checked: 0 };
  let receipts: Record<string, any> = {};
  for (let k = 0; k < ids.length; k += 1000) {
    const res = await fetchImpl(URL_RECEIPTS, { method: "POST", headers: headers({ env }), body: JSON.stringify({ ids: ids.slice(k, k + 1000) }), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) receipts = { ...receipts, ...((await res.json().catch(() => ({}))) as any).data };
  }
  for (const r of rows) {
    const mine = (r.providerMessageId ?? "").split(",");
    const got = mine.map((id) => receipts[id]).filter(Boolean);
    if (got.length < mine.length) continue; // لسه مفيش إيصال لكل التذاكر
    const bad = got.find((x) => x.status !== "ok");
    await recordReceipt({ provider: "expo", providerMessageId: r.providerMessageId!, status: bad ? "failed" : "delivered", error: bad?.details?.error ?? bad?.message, now });
  }
  return { checked: rows.length };
}
