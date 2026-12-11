// الصلاحيات اللي بيتبني عليها RBAC. الدور = مجموعة منها وقابل للتعديل لكل مؤسسة.
export const PERMISSIONS = [
  "org.manage",
  "privacy.manage",
  "school.manage",
  "user.view",
  "user.manage",
  "role.manage",
  "audit.view",
  "file.upload",
  "settings.manage",
  "academic.view",
  "academic.manage",
  "student.view",
  "student.manage",
  "student.import",
  "consent.manage",
  "self.view",
  "notification.send",
  "notification.view",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

// أدوار النظام الافتراضية، بتتنسخ لكل مؤسسة جديدة.
export const SYSTEM_ROLES: Record<string, { name: string; permissions: Permission[] }> = {
  org_admin: { name: "مدير المؤسسة", permissions: [...PERMISSIONS] },
  school_admin: {
    name: "مدير الفرع",
    permissions: ["user.view", "user.manage", "audit.view", "file.upload", "academic.view", "academic.manage", "student.view", "student.manage", "student.import", "consent.manage", "notification.send", "notification.view"],
  },
  // المعلم بيشوف شعبه وطلابها بس (النطاق في الكود مش في الصلاحية)
  teacher: { name: "معلم", permissions: ["academic.view", "student.view", "file.upload", "notification.send", "notification.view"] },
  student: { name: "طالب", permissions: ["self.view"] },
  guardian: { name: "ولي أمر", permissions: ["self.view"] },
};

export const PERSON_KINDS = ["staff", "teacher", "student", "guardian"] as const;
export type PersonKind = (typeof PERSON_KINDS)[number];

export const LOCALES = ["ar", "en"] as const;
export type Locale = (typeof LOCALES)[number];
