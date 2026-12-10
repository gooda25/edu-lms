import { SYSTEM_ROLES } from "@lms/shared";
import { prisma } from "./db";

// أدوار النظام لكل مؤسسة: بتتزامن مع الكود (صلاحيات جديدة بتوصل المؤسسات القديمة).
// الأدوار المخصصة (isSystem=false) مبتتلمسش.
export async function syncSystemRoles(orgId?: string) {
  const orgs = orgId ? [{ id: orgId }] : await prisma.organization.findMany({ select: { id: true } });
  for (const o of orgs) {
    for (const [key, r] of Object.entries(SYSTEM_ROLES)) {
      const existing = await prisma.role.findFirst({ where: { orgId: o.id, key } });
      if (existing) await prisma.role.update({ where: { id: existing.id }, data: { name: r.name, permissions: r.permissions, isSystem: true } });
      else await prisma.role.create({ data: { orgId: o.id, key, name: r.name, permissions: r.permissions, isSystem: true } });
    }
  }
}
