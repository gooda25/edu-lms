import type { ReactNode } from "react";
import { I18nManager, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";
import { useSession } from "../session";

// عناصر واجهة صغيرة بألوان الهوية الموحدة. كل زرار ومدخل له اسم يقرأه قارئ الشاشة.
export function Screen({ children }: { children: ReactNode }) {
  const { palette } = useSession();
  return <ScrollView style={{ backgroundColor: palette.bg }} contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>;
}
export function Card({ children, label }: { children: ReactNode; label?: string }) {
  const { palette } = useSession();
  return <View accessible={!!label} accessibilityLabel={label} style={[s.card, { backgroundColor: palette.bgCard, borderColor: palette.border }]}>{children}</View>;
}
export function H({ children }: { children: ReactNode }) {
  const { palette } = useSession();
  return <Text accessibilityRole="header" style={[s.h, { color: palette.text }]}>{children}</Text>;
}
export function P({ children, sub }: { children: ReactNode; sub?: boolean }) {
  const { palette } = useSession();
  return <Text style={{ color: sub ? palette.textSub : palette.text, fontSize: 15, textAlign: I18nManager.isRTL ? "right" : "left" }}>{children}</Text>;
}
export function Btn({ title, onPress, primary, disabled, danger }: { title: string; onPress: () => void; primary?: boolean; disabled?: boolean; danger?: boolean }) {
  const { palette } = useSession();
  const bg = primary ? palette.btnPri : "transparent";
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [s.btn, { backgroundColor: bg, borderColor: danger ? palette.dangerText : palette.border, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }]}>
      <Text style={{ color: primary ? palette.btnPriText : danger ? palette.dangerText : palette.text, fontWeight: "700" }}>{title}</Text>
    </Pressable>
  );
}
export function Field({ label, ...p }: { label: string } & TextInputProps) {
  const { palette } = useSession();
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: palette.textSub, fontSize: 13 }}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={palette.textMuted} {...p}
        style={[s.input, { color: palette.text, backgroundColor: palette.bgInput, borderColor: palette.border, textAlign: I18nManager.isRTL ? "right" : "left" }, p.style]} />
    </View>
  );
}
export function Msg({ err, ok, note }: { err?: string | null; ok?: string | null; note?: string | null }) {
  const { palette } = useSession();
  const text = err ?? ok ?? note;
  if (!text) return null;
  const [bg, fg] = err ? [palette.danger, palette.dangerText] : ok ? [palette.success, palette.successText] : [palette.warning, palette.warningText];
  return <View accessibilityRole="alert" style={[s.msg, { backgroundColor: bg }]}><Text style={{ color: fg }}>{text}</Text></View>;
}
const s = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 12, padding: 14, gap: 8 },
  h: { fontSize: 18, fontWeight: "800" },
  btn: { borderWidth: 1, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 16, alignItems: "center", minHeight: 44, justifyContent: "center" },
  input: { borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 16, minHeight: 44 },
  msg: { padding: 12, borderRadius: 10 },
});
