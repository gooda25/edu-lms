import { Redirect } from "expo-router";
import { useSession } from "../src/session";

export default function Index() {
  const { ready, me } = useSession();
  if (!ready) return null;
  if (!me) return <Redirect href="/login" />;
  if (me.mustChangePassword) return <Redirect href="/change-password" />;
  return <Redirect href="/(tabs)/home" />;
}
