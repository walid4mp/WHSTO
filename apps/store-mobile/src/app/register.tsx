import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Linking } from "react-native";
import { Btn, Check, ErrorNote, Field, LinkTxt, Screen, Txt } from "../components/ui";
import { whsto } from "../lib/api";
import { useAuth, type Signed } from "../lib/auth";
import { SOCIAL_URL } from "../lib/config";
import { useAction } from "../lib/hooks";
import { useT } from "../lib/i18n";
import { deviceName } from "../lib/next";

export default function Register() {
  const { t, lang } = useT(), { signIn } = useAuth(), { next } = useLocalSearchParams<{ next?: string }>(), [f, set] = useState({ email: "", displayName: "", username: "", birthDate: "", password: "" }), [agreed, setAgreed] = useState(false);
  const on = (k: keyof typeof f) => ({ value: f[k], onChangeText: (v: string) => set((p) => ({ ...p, [k]: v })) }), birth = f.birthDate.trim().replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[/.]/g, "-");
  const ok = agreed && f.displayName.trim() && /^[a-zA-Z0-9_.]{3,32}$/.test(f.username.trim()) && /^\S+@\S+\.\S+$/.test(f.email.trim()) && /^\d{4}-\d{2}-\d{2}$/.test(birth) && f.password.length >= 8 && /[A-Za-z]/.test(f.password) && /\d/.test(f.password);
  const go = useAction(async () => { await signIn(await whsto<Signed>("/auth/register", { auth: false, body: { email: f.email.trim(), username: f.username.trim(), displayName: f.displayName.trim(), birthDate: birth, password: f.password, locale: lang, acceptTerms: true, deviceName: deviceName() } })); router.replace({ pathname: "/verify", params: { next } }); });
  return <Screen title={t("auth.register")}><Txt dim>{t("auth.register_lead")}</Txt><Field label={t("auth.name")} autoComplete="name" maxLength={64} {...on("displayName")} /><Field label={t("auth.username")} hint={t("auth.username_hint")} ltr autoCapitalize="none" autoCorrect={false} autoComplete="username-new" maxLength={32} {...on("username")} /><Field label={t("auth.email")} ltr keyboardType="email-address" autoCapitalize="none" autoComplete="email" maxLength={254} {...on("email")} />
    <Field label={t("auth.birth")} hint={t("auth.birth_hint")} ltr keyboardType="numbers-and-punctuation" maxLength={10} {...on("birthDate")} /><Field label={t("auth.password")} hint={t("auth.password_hint")} ltr secureTextEntry autoCapitalize="none" autoComplete="new-password" maxLength={128} {...on("password")} />
    <Check label={t("auth.terms")} checked={agreed} onChange={setAgreed} /><LinkTxt onPress={() => void Linking.openURL(`${SOCIAL_URL}/p/terms`)}>{t("auth.read_terms")}</LinkTxt><ErrorNote error={go.error} /><Btn kind="main" title={t("auth.register")} busy={go.busy} disabled={!ok} onPress={() => void go.run()} /><Btn title={t("auth.login")} onPress={() => router.replace({ pathname: "/login", params: { next } })} /></Screen>;
}
