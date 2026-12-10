// الصلاحيات اللي بيتبني عليها RBAC. الدور = مجموعة منها وقابل للتعديل لكل مؤسسة.
export const PERMISSIONS = [
  "org.manage",
  "school.manage",
  "user.read",
  "user.manage",
  "role.manage",
  "audit.read",
  "file.upload",
  "settings.manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

// أدوار النظام الافتراضية، بتتنسخ لكل مؤسسة جديدة.
export const SYSTEM_ROLES: Record<string, { name: string; permissions: Permission[] }> = {
  org_admin: { name: "مدير المؤسسة", permissions: [...PERMISSIONS] },
  school_admin: {
    name: "مدير الفرع",
    permissions: ["user.read", "user.manage", "audit.read", "file.upload"],
  },
};

export const LOCALES = ["ar", "en"] as const;
export type Locale = (typeof LOCALES)[number];
