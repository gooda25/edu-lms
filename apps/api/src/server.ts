import { createApp } from "./app";
import { jwtSecret, signingSecret } from "./core/config";
import { syncSystemRoles } from "./core/roles";
import { startWorker } from "./services/notifications/engine";
import { effectiveEnv } from "./core/secrets";
import { pollExpoReceipts } from "./services/notifications/adapters/expo";
import { finalizeExpiredAttempts } from "./routes/quizzes";
import { cleanupUploads } from "./core/uploads";
import { runAutomations } from "./services/automations";
import { startIntegrationWorker } from "./services/integration/worker";
import { configureProviders } from "./services/notifications/adapters";

jwtSecret(); // يفشل بدري لو السر ناقص
signingSecret();
if (process.env.NODE_ENV === "production" && !process.env.FIELD_ENC_KEY) throw new Error("FIELD_ENC_KEY مطلوب في الإنتاج");
await syncSystemRoles(); // الأدوار الجديدة توصل المؤسسات القديمة
// المزوّدون من إعدادات المنصة + أسرار البيئة. من غير اختيار وأسرار، القنوات الخارجية بتفشل بصراحة (provider_not_configured).
console.log("notification providers:", await configureProviders());
// كل دقيقتين تقريبًا: إيصالات Expo، تصحيح اختبارات انتهى وقتها (الطالب قفل المتصفح)، وتنضيف رفعات متروكة
startIntegrationWorker();
startWorker(10000, async () => { await pollExpoReceipts(globalThis.fetch as any, await effectiveEnv()); await finalizeExpiredAttempts(); await cleanupUploads(); await runAutomations(); });
createApp().listen(Number(process.env.PORT ?? 4000), () => console.log("api up"));
