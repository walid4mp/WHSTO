import { useState } from "react";
import { KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Switch, View } from "react-native";
import { router } from "expo-router";
import { api, ApiError } from "../../lib/api";
import { useAuth, type Session } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { WEB_URL } from "../../lib/config";
import { Button, Field, Header, Notice, Row, Screen, Tabs, Txt, useToast } from "../../components/ui";
import { C, S } from "../../lib/theme";
import { deviceName } from "../../lib/device";
import { GenderPicker, deviceRegion, type Gender } from "../../components/Identity";

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
function validBirthDate(s: string) {
  const m = s.match(DATE_RE);
  if (!m) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.getUTCMonth() + 1 === Number(m[2]) && d < new Date();
}

export default function Register() {
  const { t, locale } = useI18n();
  const { setSession } = useAuth();
  const toast = useToast();
  /** حساب بهذه البيانات موجود: غير مؤكد (نوجّه لإكمال التأكيد) أو مؤكد (نوجّه لتسجيل الدخول) */
  const [existing, setExisting] = useState<"pending" | "taken" | null>(null);
  const [mode, setMode] = useState<"email" | "phone">("email");
  const [f, setF] = useState({ email: "", phone: "", password: "", username: "", displayName: "", birthDate: "", acceptTerms: false });
  const [gender, setGender] = useState<Gender | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  const validate = () => {
    const x: Record<string, string> = {};
    if (mode === "email" && !/^\S+@\S+\.\S+$/.test(f.email.trim())) x.email = t("errors.validation_error");
    if (mode === "phone" && !/^\+?[1-9]\d{7,14}$/.test(f.phone.replace(/\s/g, ""))) x.phone = t("errors.validation_error");
    if (!/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(f.password)) x.password = t("auth.passwordHint");
    if (!/^[a-zA-Z0-9_.]{3,30}$/.test(f.username.trim())) x.username = t("auth.usernameHint");
    if (!f.displayName.trim()) x.displayName = t("common.required");
    if (!validBirthDate(f.birthDate)) x.birthDate = t("mobile.birthFormat");
    else if ((Date.now() - new Date(f.birthDate).getTime()) / (365.25 * 864e5) < 13) x.birthDate = t("auth.errors.too_young");
    setErrs(x);
    return !Object.keys(x).length;
  };
  const submit = async () => {
    setErr(null); setExisting(null);
    if (!validate()) return;
    if (!f.acceptTerms) { setErr(t("mobile.mustAccept")); return; }
    setBusy(true);
    try {
      const r = await api<Session & { resumed?: boolean }>("/auth/register", { body: { ...(mode === "email" ? { email: f.email.trim() } : { phone: f.phone.replace(/\s/g, "") }), password: f.password, username: f.username.trim(), displayName: f.displayName.trim(), birthDate: f.birthDate, acceptTerms: true, locale, deviceName: deviceName(), ...(gender ? { gender } : {}), deviceRegion: deviceRegion() } });
      await setSession(r);
      // حساب سابق غير مؤكد بنفس البيانات: نكمل تأكيده بدل إنشاء حساب مكرر
      if (r.resumed) toast(t("auth.resumed"));
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      if (code === "email_pending_verification" || code === "phone_pending_verification") setExisting("pending");
      else if (code === "email_taken" || code === "phone_taken") setExisting("taken");
      setErr(code === "duplicate" ? t("errors.duplicate") : errorText(e, t));
    } finally { setBusy(false); }
  };
  return (
    <Screen>
      <Header title={t("auth.registerTitle")} onBack={() => router.back()} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: S(3), gap: S(2) }} keyboardShouldPersistTaps="handled">
          <Txt variant="muted">{t("auth.registerSub")}</Txt>
          <Tabs value={mode} onChange={setMode} items={[{ key: "email", label: t("auth.email") }, { key: "phone", label: t("auth.phone") }]} />
          {err && <Notice text={err} />}
          {existing ? (
            <Row gap={1} style={{ flexWrap: "wrap" }}>
              <Button small title={existing === "pending" ? t("auth.goLogin") : t("auth.login")} onPress={() => router.replace({ pathname: "/login", params: { identifier: mode === "email" ? f.email.trim() : f.phone.replace(/\s/g, "") } })} />
              <Button small kind="ghost" title={t("auth.forgot")} onPress={() => router.push({ pathname: "/forgot", params: { identifier: mode === "email" ? f.email.trim() : f.phone.replace(/\s/g, "") } })} />
            </Row>
          ) : null}
          {mode === "email"
            ? <Field label={t("auth.email")} value={f.email} onChangeText={set("email")} error={errs.email} keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" />
            : <Field label={t("auth.phone")} value={f.phone} onChangeText={set("phone")} error={errs.phone} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" placeholder="+213…" />}
          <Field label={t("auth.username")} value={f.username} onChangeText={set("username")} error={errs.username} hint={t("auth.usernameHint")} autoCapitalize="none" autoCorrect={false} autoComplete="username-new" />
          <Field label={t("auth.displayName")} value={f.displayName} onChangeText={set("displayName")} error={errs.displayName} autoComplete="name" textContentType="name" maxLength={50} />
          <Field label={t("auth.password")} value={f.password} onChangeText={set("password")} error={errs.password} hint={t("auth.passwordHint")} secureTextEntry autoComplete="new-password" textContentType="newPassword" />
          <Field label={t("auth.birthDate")} value={f.birthDate} onChangeText={set("birthDate")} error={errs.birthDate} hint={`${t("mobile.birthFormat")} — ${t("auth.ageHint")}`} placeholder="2000-01-31" keyboardType="numbers-and-punctuation" maxLength={10} autoComplete="birthdate-full" />
          <View style={{ gap: S(1) }}>
            <Txt variant="label">{t("idn.gender.title")}</Txt>
            <GenderPicker value={gender} onChange={setGender} />
            <Txt variant="faint">{t("idn.gender.hint")}</Txt>
          </View>
          <Row gap={1.5} style={{ alignItems: "flex-start" }}>
            <View style={Platform.OS === "web" ? { direction: "ltr" } : undefined}>
              <Switch value={f.acceptTerms} onValueChange={set("acceptTerms")} trackColor={{ true: C.purple, false: C.surface2 }} thumbColor={C.text} {...({ activeThumbColor: C.text } as object)} accessibilityLabel={t("auth.acceptTerms")} />
            </View>
            <View style={{ flex: 1, gap: S(0.5) }}>
              <Txt variant="small">{t("auth.acceptTerms")}</Txt>
              <Row gap={2} style={{ flexWrap: "wrap", rowGap: S(0.5) }}>
                {(["terms", "privacy", "community-guidelines"] as const).map((s) => (
                  <Pressable key={s} onPress={() => Linking.openURL(`${WEB_URL}/p/${s}`)} accessibilityRole="link" hitSlop={8}><Txt variant="small" style={{ color: C.blue }}>{t(`site.pages.${s}`)}</Txt></Pressable>
                ))}
              </Row>
            </View>
          </Row>
          <Button title={t("auth.register")} onPress={submit} loading={busy} />
          <Button title={`${t("auth.haveAccount")} ${t("auth.login")}`} kind="plain" onPress={() => router.replace("/login")} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
