import { AppealSheet } from "../../components/Appeal";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api, ApiError } from "../../lib/api";
import { useAuth, type Session } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { Button, Field, Header, Notice, Screen, Txt } from "../../components/ui";
import { S } from "../../lib/theme";
import { deviceName } from "../../lib/device";
import { AccountState, stateFromError, type AccountStateKey } from "../../components/Identity";

export default function Login() {
  const { t } = useI18n();
  const { setSession } = useAuth();
  // قد يأتي البريد/الهاتف من شاشة التسجيل (حساب موجود) فيُملأ مسبقاً
  const params = useLocalSearchParams<{ identifier?: string }>();
  const [identifier, setIdentifier] = useState(typeof params.identifier === "string" ? params.identifier : "");
  const [password, setPassword] = useState("");
  const [mfa, setMfa] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // حساب محظور/موقوف/مقفل: صورة الحالة ورسالتها بدل نص الخطأ المجرد
  const [state, setState] = useState<{ key: AccountStateKey; until?: string | null } | null>(null);
  const [appealOpen, setAppealOpen] = useState(false);
  const submit = async () => {
    setErr(null); setState(null);
    if (!mfa && (!identifier.trim() || !password)) { setErr(t("common.required")); return; }
    setBusy(true);
    try {
      if (mfa) await setSession(await api<Session>("/auth/login/2fa", { body: { mfaToken: mfa, code: code.trim(), deviceName: deviceName() } }));
      else {
        const r = await api<Session & { mfaRequired?: boolean; mfaToken?: string }>("/auth/login", { body: { identifier: identifier.trim(), password, deviceName: deviceName() } });
        if (r.mfaRequired && r.mfaToken) setMfa(r.mfaToken); else await setSession(r);
      }
    } catch (e) {
      const k = e instanceof ApiError ? stateFromError(e.code) : null;
      if (k) setState({ key: k, until: (e as ApiError & { details?: { until?: string } }).details?.until ?? null });
      else setErr(errorText(e, t));
    } finally { setBusy(false); }
  };
  return (
    <Screen>
      <Header title={mfa ? t("auth.twofaTitle") : t("auth.loginTitle")} onBack={() => (mfa ? setMfa(null) : router.back())} />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: S(3), gap: S(2) }} keyboardShouldPersistTaps="handled">
          <Txt variant="muted">{mfa ? t("auth.twofaSub") : t("auth.loginSub")}</Txt>
          {state && <AccountState state={state.key} until={state.until} compact />}
          {state && (state.key === "suspended" || state.key === "banned") && <Button kind="secondary" small title={t("safety.loginAppeal")} onPress={() => setAppealOpen(true)} testID="login-appeal" />}
          {appealOpen && <AppealSheet path="/auth/appeal" credentials onClose={() => setAppealOpen(false)} onSent={() => setAppealOpen(false)} />}
          {err && <Notice text={err} />}
          {mfa ? <Field label={t("auth.code")} value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" autoFocus maxLength={12} />
            : <>
              <Field label={t("auth.identifier")} value={identifier} onChangeText={setIdentifier} autoCapitalize="none" autoCorrect={false} autoComplete="username" textContentType="username" />
              <Field label={t("auth.password")} value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" onSubmitEditing={submit} />
            </>}
          <Button title={mfa ? t("auth.verify") : t("auth.login")} onPress={submit} loading={busy} />
          {!mfa && <>
            <Button title={t("auth.forgot")} kind="plain" onPress={() => router.push("/forgot")} />
            <Button title={`${t("auth.noAccount")} ${t("auth.register")}`} kind="plain" onPress={() => router.replace("/register")} />
          </>}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
