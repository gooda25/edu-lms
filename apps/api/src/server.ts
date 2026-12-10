import { createApp } from "./app";
import { jwtSecret } from "./core/config";

jwtSecret(); // يفشل بدري لو السر ناقص
createApp().listen(Number(process.env.PORT ?? 4000), () => console.log("api up"));
