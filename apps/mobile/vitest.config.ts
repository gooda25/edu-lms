import { defineConfig } from "vitest/config";
// اختبارات المكتبات الصافية (من غير React Native): الـAPI والكاش واللغة
export default defineConfig({ test: { include: ["src/**/*.test.ts"] } });
