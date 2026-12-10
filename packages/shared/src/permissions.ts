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
  "academic.read",
  "academic.manage",
  "student.read",
  "student.manage",
  "import.run",
  "consent.manage",
  "self.read",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

// أدوار النظام الافتراضية، بتتنسخ لكل مؤسسة جديدة.
export const SYSTEM_ROLES: Record<string, { name: string; permissions: Permission[] }> = {
  org_admin: { name: "مدير المؤسسة", permissions: [...PERMISSIONS] },
  school_admin: {
    name: "مدير الفرع",
    permissions: ["user.read", "user.manage", "audit.read", "file.upload", "academic.read", "academic.manage", "student.read", "student.manage", "import.run", "consent.manage"],
  },
  // المعلم بيشوف شعبه وطلابها بس (النطاق في الكود مش في الصلاحية)
  teacher: { name: "معلم", permissions: ["academic.read", "student.read", "file.upload"] },
  student: { name: "طالب", permissions: ["self.read"] },
  guardian: { name: "ولي أمر", permissions: ["self.read"] },
};

export const PERSON_KINDS = ["staff", "teacher", "student", "guardian"] as const;
export type PersonKind = (typeof PERSON_KINDS)[number];

export const LOCALES = ["ar", "en"] as const;
export type Locale = (typeof LOCALES)[number];
