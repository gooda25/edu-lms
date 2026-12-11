import crypto from "node:crypto";
import { prisma } from "../../core/db";
import { decryptField } from "../../core/crypto";
import { assertSafeWebhookUrl } from "../../core/safeUrl";
import { signRequest } from "../../core/security";
import { cfg, minutesList } from "../../core/settingsRegistry";

// الأحداث الصادرة (LMS إلى SMS): بتتحط في طابور وتتبعت بتوقيع، وبتتعاد لو المستقبِل مش متاح.
// المفتاح والتوقيع والإعادة حسب قسم 7ح في docs/shared/NAMING.md.
export const DEFAULT_RETRY = [1, 5, 30, 120, 720, 1440];
const STUCK_MIN = 10;

// ضيف حدث لكل ربط فعّال لمنتج SMS في الوضع الحي. فشل الإضافة مبيوقفش العملية الأصلية.
export async function emitEvent(orgId: string, type: string, data: object, opts: { schoolId?: string | null; now?: Date } = {}) {
  try {
    const links = await prisma.productLink.findMany({ where: { organizationId: orgId, product: "sms", status: "active", mode: "live", externalLinkId: { not: null }, signingKeyEnc: { not: null } } });
    const now = opts.now ?? new Date();
    const rows = links.filter((l) => !l.schoolId || !opts.schoolId || l.schoolId === opts.schoolId).map((l) => {
      const id = crypto.randomUUID();
      return { orgId, linkId: l.id, eventId: id, type, nextAttemptAt: now, payload: { id, type, version: 1, occurredAt: now.toISOString(), source: "lms", organizationId: orgId, schoolId: opts.schoolId ?? null, data } };
    });
    if (rows.length) await prisma.integrationOutbox.createMany({ data: rows });
    return rows.length;
  } catch (e) {
    console.error("[integration] emit failed", type, e instanceof Error ? e.message : e);
    return 0;
  }
}

type Fetch = typeof fetch;

// رد المستقبِل: 2xx تمام. 408/425/429/5xx وانقطاع الشبكة = نعيد. أي 4xx تاني = فشل نهائي (dead) يظهر لمدير المؤسسة.
const retryable = (s: number) => s === 408 || s === 425 || s === 429 || s >= 500;

async function sendOne(id: string, now: Date, retry: number[], fx: Fetch): Promise<"sent" | "retry" | "dead"> {
  const row = await prisma.integrationOutbox.findUniqueOrThrow({ where: { id } });
  const link = await prisma.productLink.findUnique({ where: { id: row.linkId } });
  const fail = async (error: string, permanent: boolean): Promise<"retry" | "dead"> => {
    const delay = permanent ? null : row.attempts <= retry.length ? retry[row.attempts - 1] ?? null : null;
    if (delay === null) { await prisma.integrationOutbox.update({ where: { id }, data: { status: "dead", lastError: error, nextAttemptAt: null } }); return "dead"; }
    await prisma.integrationOutbox.update({ where: { id }, data: { status: "pending", lastError: error, nextAttemptAt: new Date(now.getTime() + delay * 60000) } });
    return "retry";
  };
  if (!link || link.status !== "active" || !link.signingKeyEnc || !link.externalLinkId) return fail("link_unavailable", false);
  const body = JSON.stringify(row.payload);
  let path: string;
  try { await assertSafeWebhookUrl(link.webhookUrl); path = new URL(link.webhookUrl).pathname; } catch (e) { return fail(`unsafe_url:${e instanceof Error ? e.message : "x"}`, true); }
  const ts = Math.floor(now.getTime() / 1000);
  const key = decryptField(link.signingKeyEnc);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), (await cfg("integration.timeoutSeconds")) * 1000);
  try {
    const res = await fx(link.webhookUrl, { method: "POST", signal: ac.signal, redirect: "manual", headers: {
      "content-type": "application/json", "x-edu-link": link.externalLinkId, "x-edu-timestamp": String(ts), "idempotency-key": row.eventId,
      "x-edu-signature": signRequest(key, { timestamp: ts, method: "POST", path, rawBody: body }),
    }, body });
    if (res.status >= 200 && res.status < 300) { await prisma.integrationOutbox.update({ where: { id }, data: { status: "sent", sentAt: now, lastError: null, nextAttemptAt: null } }); return "sent"; }
    return fail(`http_${res.status}`, !retryable(res.status));
  } catch (e) {
    return fail(e instanceof Error ? e.message.slice(0, 200) : "network_error", false);
  } finally { clearTimeout(timer); }
}

export async function processOutbox(opts: { now?: Date; limit?: number; fetchImpl?: Fetch } = {}) {
  const now = opts.now ?? new Date(), limit = opts.limit ?? (await cfg("integration.batchSize")), fx = opts.fetchImpl ?? globalThis.fetch;
  const retry = minutesList(await cfg("integration.retryMinutes"), DEFAULT_RETRY);
  await prisma.$executeRaw`UPDATE integration_outbox SET status = 'pending', "nextAttemptAt" = ${now} WHERE status = 'sending' AND "claimedAt" < ${new Date(now.getTime() - STUCK_MIN * 60000)}`;
  // أخد الشغل بقفل SKIP LOCKED: أكتر من نسخة سيرفر مبتبعتش نفس الحدث مرتين
  const claimed = await prisma.$queryRaw<{ id: string }[]>`UPDATE integration_outbox SET status = 'sending', "claimedAt" = ${now}, attempts = attempts + 1 WHERE id IN (SELECT id FROM integration_outbox WHERE status = 'pending' AND "nextAttemptAt" <= ${now} ORDER BY "nextAttemptAt" LIMIT ${limit} FOR UPDATE SKIP LOCKED) RETURNING id`;
  let sent = 0, retried = 0, dead = 0;
  for (let i = 0; i < claimed.length; i += 5) {
    await Promise.all(claimed.slice(i, i + 5).map(async ({ id }) => {
      const r = await sendOne(id, now, retry, fx);
      if (r === "sent") sent++; else if (r === "retry") retried++; else dead++;
    }));
  }
  return { claimed: claimed.length, sent, retried, dead };
}
