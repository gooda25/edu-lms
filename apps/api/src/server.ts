import { createApp } from "./app";
import { jwtSecret, signingSecret } from "./core/config";
import { syncSystemRoles } from "./core/roles";
import { startWorker } from "./services/notifications/engine";
import { logProvider, setProvider } from "./services/notifications/providers";

jwtSecret(); // يفشل بدري لو السر ناقص
signingSecret();
if (process.env.NODE_ENV === "production" && !process.env.FIELD_ENC_KEY) throw new Error("FIELD_ENC_KEY مطلوب في الإنتاج");
await syncSystemRoles(); // الأدوار الجديدة توصل المؤسسات القديمة
// مزوّد اللوج للتطوير فقط. في الإنتاج مفيش مزوّد لحد ما أحمد يختار حساب (البريد/SMS/push)، وساعتها القنوات بتفشل بصراحة.
if (process.env.NOTIFICATIONS_PROVIDER === "log") for (const c of ["email", "sms", "push", "whatsapp"] as const) setProvider(c, logProvider());
startWorker();
createApp().listen(Number(process.env.PORT ?? 4000), () => console.log("api up"));
