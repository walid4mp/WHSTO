import { useState } from "react";
import { ScrollView } from "react-native";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { Button, Field, Header, Notice, Screen, Txt } from "../components/ui";
import { S } from "../lib/theme";

/** تأكيد البريد/الهاتف برمز OTP — شرط لاستخدام التطبيق */
export default function Verify() {
  const { t } = useI18n();
  const { user, reload, logout } = useAuth();
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    setBusy(true); setMsg(null);
    try { await api("/auth/verify-contact", { body: { code: code.trim() } }); await reload(); }
    catch (e) { setMsg({ ok: false, text: errorText(e, t) }); } finally { setBusy(false); }
  };
  const resend = async () => {
    try { await api("/auth/resend-verification", { method: "POST" }); setMsg({ ok: true, text: t("auth.resent") }); }
    catch (e) { setMsg({ ok: false, text: errorText(e, t) }); }
  };
  return (
    <Screen>
      <Header title={t("auth.verifyTitle")} />
      <ScrollView contentContainerStyle={{ padding: S(3), gap: S(2) }} keyboardShouldPersistTaps="handled">
        <Txt variant="muted">{t("auth.verifySub")}</Txt>
        <Txt variant="bold">{user?.email ?? user?.phone}</Txt>
        {msg && <Notice kind={msg.ok ? "success" : "error"} text={msg.text} />}
        <Field label={t("auth.code")} value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={8} autoFocus />
        <Button title={t("auth.verify")} onPress={verify} loading={busy} disabled={code.trim().length < 4} />
        <Button title={t("auth.resend")} kind="ghost" onPress={resend} />
        <Button title={t("nav.logout")} kind="plain" onPress={logout} />
      </ScrollView>
    </Screen>
  );
}
