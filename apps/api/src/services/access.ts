import type { Request } from "express";
import type { Prisma } from "@prisma/client";
import { scopeSchoolIds } from "../core/middleware";

// مين يشوف أنهي طالب. fail closed: أي حالة مش مفهومة = null (ممنوع).
export async function studentWhere(req: Request): Promise<Prisma.StudentProfileWhereInput | null> {
  const u = req.user;
  if (!u) return null;
  const schools = await scopeSchoolIds(req);
  const base = { orgId: u.orgId, schoolId: { in: schools } };
  if (u.permissions.has("student.manage")) return base;
  if (u.permissions.has("student.view") && ["teacher", "staff"].includes(u.kind))
    return { ...base, user: { enrollments: { some: { status: "active", section: { OR: [{ staff: { some: { userId: u.id } } }, { parent: { staff: { some: { userId: u.id } } } }] } } } } };
  if (u.kind === "guardian") return { orgId: u.orgId, user: { guardians: { some: { guardianId: u.id } } } };
  if (u.kind === "student") return { orgId: u.orgId, userId: u.id };
  return null;
}

export const maskNationalId = (nid: string) => (nid.length > 4 ? "*".repeat(nid.length - 4) + nid.slice(-4) : "****");
