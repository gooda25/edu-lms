import { createApp } from "./app";
import { jwtSecret, signingSecret } from "./core/config";
import { syncSystemRoles } from "./core/roles";

jwtSecret(); // يفشل بدري لو السر ناقص
signingSecret();
if (process.env.NODE_ENV === "production" && !process.env.FIELD_ENC_KEY) throw new Error("FIELD_ENC_KEY مطلوب في الإنتاج");
await syncSystemRoles(); // الأدوار الجديدة توصل المؤسسات القديمة
createApp().listen(Number(process.env.PORT ?? 4000), () => console.log("api up"));
