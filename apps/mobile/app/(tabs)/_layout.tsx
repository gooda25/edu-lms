import { Redirect, Tabs } from "expo-router";
import { t } from "../../src/lib/i18n";
import { useSession } from "../../src/session";

export default function TabsLayout() {
  const { ready, me, palette, locale } = useSession();
  if (ready && !me) return <Redirect href="/login" />;
  void locale; // إعادة الرسم عند تغيير اللغة
  const opts = { headerStyle: { backgroundColor: palette.bgCard }, headerTintColor: palette.text, tabBarStyle: { backgroundColor: palette.bgCard, borderTopColor: palette.border }, tabBarActiveTintColor: palette.accent, tabBarInactiveTintColor: palette.textSub };
  return (
    <Tabs screenOptions={opts}>
      <Tabs.Screen name="home" options={{ title: t("الرئيسية", "Home") }} />
      <Tabs.Screen name="courses" options={{ title: t("المقررات", "Courses") }} />
      <Tabs.Screen name="lost-found" options={{ title: t("المفقودات", "Lost and found") }} />
      <Tabs.Screen name="magazine" options={{ title: t("المجلة", "Magazine") }} />
      <Tabs.Screen name="more" options={{ title: t("المزيد", "More") }} />
    </Tabs>
  );
}
