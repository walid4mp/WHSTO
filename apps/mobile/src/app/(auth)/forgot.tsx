import { useEffect, useState } from "react";
import { ScrollView } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api, ApiError } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { Button, Field, Header, Notice, Screen, Txt } from "../../components/ui";
import { S } from "../../lib/theme";

export default function Forgot() {
  const { t } = useI18n();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const params = useLocalSearchParams<{ identifier?: string }>();
  const [identifier, setIdentifier] = useState(typeof params.identifier === "string" ? params.identifier : "");
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (wait <= 0) return;
    const tm = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(tm);
  }, [wait]);
  /** إرسال الرمز (أو إعادة إرساله بعد انتهاء المهلة) */
  const sendCode = async () => {
    const r = await api<{ ok: true; resendAfterSec?: number }>("/auth/password/forgot", { body: { identifier: identifier.trim() } });
    setWait(r.resendAfterSec ?? 60); setSent(true);
  };
  const resend = async () => {
    setErr(null); setBusy(true);
    try { await sendCode(); }
    catch (e) {
      const after = e instanceof ApiError ? (e.details as { retryAfterSec?: number } | undefined)?.retryAfterSec : undefined;
      if (after) setWait(Math.ceil(after));
      setErr(errorText(e, t));
    } finally { setBusy(false); }
  };
  const submit = async () => {
    setErr(null);
    if (step === 2 && !/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(pw)) { setErr(t("auth.passwordHint")); return; }
    setBusy(true);
    try {
      if (step === 1) { await sendCode(); setStep(2); }
      else { await api("/auth/password/reset", { body: { identifier: identifier.trim(), code: code.trim(), newPassword: pw } }); setStep(3); }
    } catch (e) {
      const after = e instanceof ApiError ? (e.details as { retryAfterSec?: number } | undefined)?.retryAfterSec : undefined;
      if (after) setWait(Math.ceil(after));
      setErr(errorText(e, t));
    } finally { setBusy(false); }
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
            {sent ? <Notice kind="info" text={t("auth.codeValidFor", { m: 10 })} /> : null}
            <Field label={t("auth.code")} value={code} onChangeText={(v) => setCode(v.replace(/\D/g, ""))} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} />
            <Field label={t("auth.newPassword")} value={pw} onChangeText={setPw} secureTextEntry autoComplete="new-password" hint={t("auth.passwordHint")} />
          </>}
          <Button title={step === 1 ? t("auth.sendCode") : t("common.confirm")} onPress={submit} loading={busy} disabled={!identifier.trim() || (step === 2 && code.length !== 6)} />
          {step === 2 && <Button kind="ghost" title={wait > 0 ? t("auth.resendIn", { s: wait }) : t("auth.resend")} onPress={resend} disabled={busy || wait > 0} />}
        </>}
      </ScrollView>
    </Screen>
  );
}
