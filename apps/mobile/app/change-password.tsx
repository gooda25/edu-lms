import { useRouter } from "expo-router";
import { useState } from "react";
import { Screen, Card, H, P, Field, Btn, Msg } from "../src/ui";
import { t } from "../src/lib/i18n";
import { useSession } from "../src/session";

// كلمة المرور المؤقتة لازم تتغيّر قبل أي استخدام (السيرفر بيرفض باقي الطلبات لحد ما تتغيّر)
export default function ChangePassword() {
  const { client, refreshMe } = useSession();
  const router = useRouter();
  const [cur, setCur] = useState(""); const [next, setNext] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setErr(null);
    try { await client.request("/auth/change-password", { body: { current: cur, next } }); await refreshMe(); router.replace("/"); } catch (x) { setErr((x as Error).message); }
  };
  return (
    <Screen><Card>
      <H>{t("تغيير كلمة المرور", "Change password")}</H>
      <P sub>{t("يجب تغيير كلمة المرور المؤقتة قبل المتابعة.", "You must change the temporary password before continuing.")}</P>
      <Field label={t("كلمة المرور الحالية", "Current password")} secureTextEntry value={cur} onChangeText={setCur} />
      <Field label={t("كلمة المرور الجديدة", "New password")} secureTextEntry value={next} onChangeText={setNext} />
      <Msg err={err} />
      <Btn primary title={t("حفظ", "Save")} disabled={!cur || next.length < 8} onPress={go} />
    </Card></Screen>
  );
}
