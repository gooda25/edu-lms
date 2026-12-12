import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { Text } from "react-native";
import { isOffline } from "../lib/api";
import { ORIGIN } from "../platform";
import { useSession } from "../session";

// صورة ملف محمي: رابط موقّع قصير من السيرفر ثم عرضها. الفيديو بيفتح من الرابط في المتصفح.
export function FileImage({ id, alt, onVideo }: { id: string; alt: string; onVideo?: (url: string) => void }) {
  const { client } = useSession();
  const [f, setF] = useState<{ url: string; mime: string } | null>(null);
  const [off, setOff] = useState(false);
  useEffect(() => { let on = true; client.request(`/files/${id}/link`).then((r) => on && setF({ url: ORIGIN + r.url, mime: r.mime })).catch((e) => on && setOff(isOffline(e))); return () => { on = false; }; }, [client, id]);
  if (!f) return off ? <Text accessibilityLabel={alt}>•</Text> : null;
  if (f.mime.startsWith("video/")) return <Text accessibilityRole="link" onPress={() => onVideo?.(f.url)}>▶ {alt}</Text>;
  return <Image source={{ uri: f.url }} accessibilityLabel={alt} contentFit="cover" style={{ width: "100%", height: 180, borderRadius: 8 }} />;
}
