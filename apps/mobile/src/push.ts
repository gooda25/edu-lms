import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import type { Client } from "./lib/api";
import { kv } from "./platform";

// الإشعارات وهي مفتوحة التطبيق: بتظهر كبانر
Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }) });

/**
 * تسجيل جهاز الدفع بعد الدخول. محتاج مشروع EAS (projectId في app.json extra.eas) وجهاز حقيقي،
 * ولو أي واحد ناقص بنتخطى من غير خطأ (مفيش دفع لحد ما يتظبط المشروع وقت البيلد).
 */
export async function registerPush(client: Client): Promise<void> {
  try {
    const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
    if (!projectId || !Device.isDevice) return;
    let perm = await Notifications.getPermissionsAsync();
    if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return;
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    await client.request("/me/push-devices", { body: { token, platform: Platform.OS === "ios" ? "ios" : "android" } });
    await kv.set("pushToken", token);
  } catch { /* الدفع مش مهم لدرجة يكسر الدخول */ }
}

export async function unregisterPush(client: Client): Promise<void> {
  try {
    const token = await kv.get("pushToken");
    if (token) { await client.request(`/me/push-devices/${encodeURIComponent(token)}`, { method: "DELETE" }); await kv.remove("pushToken"); }
  } catch { /* الخروج يكمل */ }
}
