import type { Request } from "express";
import { prisma } from "./db";

export async function audit(
  req: Request | null,
  e: { action: string; orgId?: string | null; schoolId?: string | null; actorId?: string | null; actorType?: string; targetType?: string; targetId?: string; meta?: object },
) {
  await prisma.auditLog.create({
    data: {
      action: e.action,
      orgId: e.orgId ?? req?.user?.orgId ?? null,
      schoolId: e.schoolId ?? null,
      actorId: e.actorId ?? req?.user?.id ?? req?.owner?.id ?? null,
      actorType: e.actorType ?? (req?.owner ? "owner" : "user"),
      targetType: e.targetType,
      targetId: e.targetId,
      meta: e.meta,
      ip: req?.ip,
    },
  });
}
