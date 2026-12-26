import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Linking } from "react-native";
import { Btn, ErrorNote, Field, LinkTxt, Screen, Txt } from "../components/ui";
import { whsto } from "../lib/api";
import { useAuth, type Signed } from "../lib/auth";
import { SOCIAL_URL } from "../lib/config";
import { useAction } from "../lib/hooks";
import { useT } from "../lib/i18n";
import { deviceName, goNext } from "../lib/next";

export default function Login() {
  const { t } = useT(), { signIn } = useAuth(), { next } = useLocalSearchParams<{ next?: string }>(), [id, setId] = useState(""), [pw, setPw] = useState(""), [mfa, setMfa] = useState(""), [code, setCode] = useState("");
  const go = useAction(async () => {
    const r = await whsto<Signed | { mfaRequired: true; mfaToken: string }>(mfa ? "/auth/login/2fa" : "/auth/login", { auth: false, body: mfa ? { mfaToken: mfa, code: code.trim(), deviceName: deviceName() } : { identifier: id.trim(), password: pw, deviceName: deviceName() } });
    if ("mfaRequired" in r) { setMfa(r.mfaToken); setPw(""); } else { await signIn(r); goNext(next); }
  });
  return <Screen title={t("auth.login")}>{mfa ? <Field key="mfa" label={t("auth.mfa")} hint={t("auth.mfa_hint")} ltr autoFocus autoComplete="one-time-code" autoCapitalize="none" maxLength={20} value={code} onChangeText={setCode} /> : <><Txt dim>{t("auth.login_lead")}</Txt><Field label={t("auth.identifier")} ltr autoCapitalize="none" autoCorrect={false} autoComplete="username" maxLength={254} value={id} onChangeText={setId} /><Field label={t("auth.password")} ltr secureTextEntry autoCapitalize="none" autoComplete="current-password" maxLength={128} value={pw} onChangeText={setPw} onSubmitEditing={() => void go.run()} /><LinkTxt onPress={() => void Linking.openURL(`${SOCIAL_URL}/forgot`)}>{t("auth.forgot")}</LinkTxt></>}
    <ErrorNote error={go.error} /><Btn kind="main" title={t(mfa ? "auth.continue" : "auth.login")} busy={go.busy} disabled={mfa ? code.trim().length < 6 : id.trim().length < 3 || !pw} onPress={() => void go.run()} />
    {mfa ? <LinkTxt onPress={() => { setMfa(""); setCode(""); go.setError(undefined); }}>{t("c.back")}</LinkTxt> : <Btn title={t("auth.register")} onPress={() => router.replace({ pathname: "/register", params: { next } })} />}</Screen>;
}
