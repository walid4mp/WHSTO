import { useState } from "react";
import { ScrollView } from "react-native";
import { router } from "expo-router";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { Button, Field, Header, Notice, Screen, Txt } from "../../components/ui";
import { S } from "../../lib/theme";

export default function Forgot() {
  const { t } = useI18n();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [identifier, setIdentifier] = useState("");
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setErr(null);
    if (step === 2 && !/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(pw)) { setErr(t("auth.passwordHint")); return; }
    setBusy(true);
    try {
      if (step === 1) { await api("/auth/password/forgot", { body: { identifier: identifier.trim() } }); setStep(2); }
      else { await api("/auth/password/reset", { body: { identifier: identifier.trim(), code: code.trim(), newPassword: pw } }); setStep(3); }
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Screen>
      <Header title={t("auth.resetTitle")} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: S(3), gap: S(2) }} keyboardShouldPersistTaps="handled">
        {step === 3 ? <>
          <Notice kind="success" text={t("auth.resetDone")} />
          <Button title={t("auth.login")} onPress={() => router.replace("/login")} />
        </> : <>
          <Txt variant="muted">{t("auth.resetSub")}</Txt>
          {err && <Notice text={err} />}
          <Field label={t("auth.identifier")} value={identifier} onChangeText={setIdentifier} autoCapitalize="none" editable={step === 1} autoComplete="username" />
          {step === 2 && <>
            <Field label={t("auth.code")} value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={8} />
            <Field label={t("auth.newPassword")} value={pw} onChangeText={setPw} secureTextEntry autoComplete="new-password" hint={t("auth.passwordHint")} />
          </>}
          <Button title={step === 1 ? t("auth.sendCode") : t("common.confirm")} onPress={submit} loading={busy} disabled={!identifier.trim()} />
        </>}
      </ScrollView>
    </Screen>
  );
}
