import type { Request } from "express";
import { prisma } from "../core/db";

// مسؤول المؤسسة الأعلى (زي «super_admin» في مكتباتي): بيعدّل إعدادات المؤسسة أو الفروع
export const isSuper = (req: Request) => !!req.user && (req.user.permissions.has("settings.manage") || req.user.permissions.has("school.manage"));

async function flags(req: Request) {
  return prisma.user.findUnique({ where: { id: req.user!.id }, select: { magazineEditor: true, lostFoundHandler: true, kind: true } });
}

// المفقودات: المسؤول الأعلى، مدير الفرع (إدارة أكاديمية)، أو من عيّنه المسؤول. الطلاب وأولياء الأمور لا.
export async function canManageLostFound(req: Request): Promise<boolean> {
  if (!req.user) return false;
  const u = await flags(req);
  if (!u || u.kind === "student" || u.kind === "guardian") return false;
  return isSuper(req) || req.user.permissions.has("academic.manage") || u.lostFoundHandler;
}

// المجلة: المسؤول الأعلى ومن يعيّنهم (إداريين ومعلمين، مش طلاب)
export async function canEditMagazine(req: Request): Promise<boolean> {
  if (!req.user) return false;
  const u = await flags(req);
  if (!u || u.kind === "student" || u.kind === "guardian") return false;
  return isSuper(req) || u.magazineEditor;
}
