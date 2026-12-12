import * as ImagePicker from "expo-image-picker";
import type { Sliceable } from "../lib/upload";

export type Picked = { name: string; data: Sliceable };
// اختيار صورة من المعرض أو الكاميرا. الفحص الحقيقي لمحتوى الملف في السيرفر مش من النوع المعلن هنا.
export async function pickPhoto(camera = false): Promise<Picked | null> {
  const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return null;
  const r = await (camera ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync)({ mediaTypes: ["images"], quality: 0.8 });
  const a = r.canceled ? null : r.assets[0];
  if (!a) return null;
  const blob = await (await fetch(a.uri)).blob();
  const ext = blob.type === "image/png" ? "png" : "jpg";
  return { name: a.fileName ?? `photo.${ext}`, data: blob };
}
