import { prisma } from "../../core/db";
import { retryInbox } from "./apply";
import { processOutbox } from "./outbox";

// عامل التكامل: الصادر كل ~15 ثانية، وإعادة الواردات المعلّقة كل دقيقتين تقريبًا (بس للمؤسسات اللي عندها معلّق)
let timer: NodeJS.Timeout | null = null;
export function startIntegrationWorker(everyMs = 15000) {
  if (timer) return;
  let tick = 0;
  timer = setInterval(() => {
    processOutbox().catch((e) => console.error("[integration] outbox", e));
    if (++tick % 8 === 0) prisma.integrationInbox.findMany({ where: { status: "pending" }, distinct: ["orgId"], select: { orgId: true } }).then((rows) => Promise.all(rows.map((r) => retryInbox(r.orgId)))).catch((e) => console.error("[integration] inbox", e));
  }, everyMs);
  timer.unref();
}
