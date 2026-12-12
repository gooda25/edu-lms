// منسوخ من docs/shared/design-tokens.json (المصدر الموحد للهوية). اختبار tokens.test.ts بيفشل لو اختلفوا.
export const TOKENS = {
  "light": {
    "bg": "#F5F8FC",
    "bgCard": "#FFFFFF",
    "bgInput": "#F8FBFF",
    "border": "#D6E4F5",
    "text": "#1B2A4A",
    "textSub": "#5B6B85",
    "textMuted": "#7E8AA0",
    "sidebar": "#1B2A4A",
    "sidebarText": "rgba(245,241,232,0.65)",
    "sidebarActive": "rgba(59,130,246,0.25)",
    "btnPri": "#3B82F6",
    "btnPriText": "#FFFFFF",
    "accent": "#2563EB",
    "accentRgb": "59,130,246",
    "success": "#F0FDF4",
    "successText": "#16A34A",
    "danger": "#FEF2F2",
    "dangerText": "#DC2626",
    "warning": "#FFF7ED",
    "warningText": "#D97706"
  },
  "dark": {
    "bg": "#0F1B2D",
    "bgCard": "rgba(255,255,255,0.05)",
    "bgInput": "rgba(255,255,255,0.06)",
    "border": "rgba(212,175,55,0.25)",
    "text": "#F5F1E8",
    "textSub": "rgba(245,241,232,0.6)",
    "textMuted": "rgba(245,241,232,0.42)",
    "sidebar": "rgba(255,255,255,0.04)",
    "sidebarText": "rgba(245,241,232,0.65)",
    "sidebarActive": "rgba(212,175,55,0.15)",
    "btnPri": "#D4AF37",
    "btnPriText": "#1B2A4A",
    "accent": "#D4AF37",
    "accentRgb": "212,175,55",
    "success": "rgba(34,197,94,0.15)",
    "successText": "#86efac",
    "danger": "rgba(220,38,38,0.15)",
    "dangerText": "#fecaca",
    "warning": "rgba(212,175,55,0.18)",
    "warningText": "#D4AF37"
  }
} as const;
export type Palette = typeof TOKENS.light | typeof TOKENS.dark;
