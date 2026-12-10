import { createApp } from "./app";
import { jwtSecret, signingSecret } from "./core/config";
import { syncSystemRoles } from "./core/roles";
import { startWorker } from "./services/notifications/engine";
import { pollExpoReceipts } from "./services/notifications/adapters/expo";
import { configureProviders } from "./services/notifications/adapters";

jwtSecret(); // يفشل بدري لو السر ناقص
signingSecret();
if (process.env.NODE_ENV === "production" && !process.env.FIELD_ENC_KEY) throw new Error("FIELD_ENC_KEY مطلوب في الإنتاج");
await syncSystemRoles(); // الأدوار الجديدة توصل المؤسسات القديمة
// المزوّدون من إعدادات المنصة + أسرار البيئة. من غير اختيار وأسرار، القنوات الخارجية بتفشل بصراحة (provider_not_configured).
console.log("notification providers:", await configureProviders());
startWorker(10000, () => pollExpoReceipts(globalThis.fetch as any, process.env));
createApp().listen(Number(process.env.PORT ?? 4000), () => console.log("api up"));
