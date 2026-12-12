import { useRouter } from "expo-router";
import { useState } from "react";
import { Screen, Card, H, Field, Btn, Msg } from "../src/ui";
import { t } from "../src/lib/i18n";
import { useSession } from "../src/session";

export default function Login() {
  const { client, refreshMe, locale, changeLocale } = useSession();
  const router = useRouter();
  const [f, setF] = useState({ orgId: "", email: "", password: "", totp: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setErr(null); setBusy(true);
    try {
      const r = await client.login({ orgId: f.orgId.trim(), email: f.email.trim(), password: f.password, totp: f.totp || undefined });
      await refreshMe();
      router.replace(r.mustChangePassword ? "/change-password" : "/");
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <Screen>
      <Card>
        <H>{t("تسجيل الدخول", "Sign in")}</H>
        <Field label={t("كود المؤسسة", "Organization code")} autoCapitalize="characters" autoCorrect={false} value={f.orgId} onChangeText={(v) => setF({ ...f, orgId: v })} />
        <Field label={t("البريد الإلكتروني", "Email")} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} value={f.email} onChangeText={(v) => setF({ ...f, email: v })} />
        <Field label={t("كلمة المرور", "Password")} secureTextEntry value={f.password} onChangeText={(v) => setF({ ...f, password: v })} />
        <Field label={t("رمز التحقق (إن وُجد)", "Verification code (if any)")} keyboardType="number-pad" value={f.totp} onChangeText={(v) => setF({ ...f, totp: v })} />
        <Msg err={err} />
        <Btn primary title={busy ? t("جارٍ الدخول", "Signing in") : t("دخول", "Sign in")} disabled={busy || !f.orgId || !f.email || !f.password} onPress={submit} />
        <Btn title={locale === "ar" ? "English" : "عربي"} onPress={() => changeLocale(locale === "ar" ? "en" : "ar")} />
      </Card>
    </Screen>
  );
}
