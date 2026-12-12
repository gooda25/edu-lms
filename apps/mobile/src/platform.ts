import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import type { TokenStore } from "./lib/api";
import type { KV } from "./lib/cache";

// عنوان الـAPI من إعداد البيئة وقت البناء (EXPO_PUBLIC_API_URL) أو app.json extra. مفيش عنوان ثابت في الكود.
export const API_URL: string = process.env.EXPO_PUBLIC_API_URL ?? (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? "";
export const ORIGIN = API_URL.replace(/\/api\/?$/, "");

// التوكنات في التخزين الآمن للجهاز (Keychain/Keystore)
export const secureTokens: TokenStore = {
  async get() { return { access: await SecureStore.getItemAsync("access"), refresh: await SecureStore.getItemAsync("refresh") }; },
  async set(t) { await SecureStore.setItemAsync("access", t.access); if (t.refresh) await SecureStore.setItemAsync("refresh", t.refresh); },
  async clear() { await SecureStore.deleteItemAsync("access"); await SecureStore.deleteItemAsync("refresh"); },
};
// الكاش (قراءات فقط، مفيهوش أسرار)
export const kv: KV = {
  get: (k) => AsyncStorage.getItem(k),
  set: (k, v) => AsyncStorage.setItem(k, v),
  remove: (k) => AsyncStorage.removeItem(k),
};
