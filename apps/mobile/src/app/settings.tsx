import { useState, type ReactNode } from "react";
import { Linking, Pressable, ScrollView, Switch, View } from "react-native";
import { router } from "expo-router";
import Constants from "expo-constants";
import { NOTIF_PREFS, fmtDate } from "@whsto/i18n";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { LOCALES, useI18n, type Locale } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { useAsync } from "../lib/useAsync";
import { WEB_URL } from "../lib/config";
import { confirmAction } from "../lib/confirm";
import { Button, Card, ErrorState, Field, Header, Loading, Notice, Row, Screen, Txt, useToast } from "../components/ui";
import { C, R, S } from "../lib/theme";
import { useAppearance, type AppearancePref } from "../lib/appearance";
import { useMotion, type MotionPref } from "../lib/motion";
import { Pressy } from "../components/motion";

type Settings = { showOnline: boolean; showLastSeen: boolean; readReceipts: boolean; messagesFrom: string; personalization: boolean; sensitiveContentFilter: boolean; shareFriendActivity: boolean; adPersonalization: boolean; notificationPrefs: Record<string, boolean> };
type Sess = { id: string; deviceName: string | null; userAgent: string | null; lastUsedAt: string; current: boolean };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <View style={{ gap: S(1) }}><Txt variant="muted" accessibilityRole="header">{title}</Txt><Card style={{ padding: 0 }}>{children}</Card></View>;
}
function Toggle({ label, value, onChange, hint }: { label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <Row style={{ padding: S(1.5), justifyContent: "space-between", minHeight: 56 }} gap={2}>
      <View style={{ flex: 1 }}><Txt>{label}</Txt>{hint && <Txt variant="faint">{hint}</Txt>}</View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: C.purple, false: C.surface2 }} thumbColor={C.text} {...({ activeThumbColor: C.text } as object)} accessibilityLabel={label} />
    </Row>
  );
}
function Choice<T extends string>({ value, options, onChange }: { value: T; options: { key: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <Row style={{ flexWrap: "wrap", padding: S(1.5) }}>
      {options.map((o) => (
        <Pressy key={o.key} onPress={() => onChange(o.key)} haptics={value === o.key ? undefined : "select"} scaleTo={0.94} accessibilityRole="radio" accessibilityState={{ checked: value === o.key }}
          style={{ paddingHorizontal: S(2), height: 36, borderRadius: R.pill, justifyContent: "center", borderWidth: 1, borderColor: value === o.key ? C.purple : C.border, backgroundColor: value === o.key ? C.purple + "33" : "transparent" }}>
          <Txt variant="small">{o.label}</Txt>
        </Pressy>
      ))}
    </Row>
  );
}

function DeleteAccount() {
  const { t } = useI18n();
  const { logout } = useAuth();
  const [step, setStep] = useState(0);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = async () => { setErr(null); try { await api("/auth/account/delete/request", { body: {} }); setStep(1); } catch (e) { setErr(errorText(e, t)); } };
  const confirm = async () => {
    if (!(await confirmAction(t("settings.deleteAccount"), t("settings.deleteWarn"), t("common.delete"), t("common.cancel")))) return;
    setBusy(true); setErr(null);
    try { await api("/auth/account/delete", { body: { code: code.trim(), password: password || undefined } }); await logout(); }
    catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <View style={{ padding: S(1.5), gap: S(1.5) }}>
      <Txt variant="muted">{t("settings.deleteWarn")}</Txt>
      {err && <Notice text={err} />}
      {step === 0 ? <Button kind="danger" title={t("settings.deleteAccount")} onPress={request} /> : <>
        <Field label={t("settings.deleteCode")} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} autoComplete="one-time-code" />
        <Field label={t("settings.currentPassword")} value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" />
        <Button kind="danger" title={t("common.confirm")} loading={busy} disabled={code.trim().length !== 6} onPress={confirm} />
      </>}
    </View>
  );
}

export default function SettingsScreen() {
  const { t, locale, setLocale } = useI18n();
  const { pref, setPref } = useAppearance();
  const motion = useMotion();
  const { user, reload, logout } = useAuth();
  const toast = useToast();
  const s = useAsync(() => api<{ settings: Settings }>("/me/settings"), []);
  const sessions = useAsync(() => api<{ items: Sess[] }>("/auth/sessions"), []);
  const save = async (patch: Partial<Settings>) => {
    const prev = s.data;
    if (prev) s.setData({ settings: { ...prev.settings, ...patch } });
    try { await api("/me/settings", { method: "PATCH", body: patch }); } catch (e) { s.setData(prev); toast(errorText(e, t)); }
  };
  const changeLocale = async (l: Locale) => { setLocale(l); api("/me/profile", { method: "PATCH", body: { locale: l } }).catch(() => {}); };
  const setPrivate = async (v: boolean) => { try { await api("/me/profile", { method: "PATCH", body: { isPrivate: v } }); await reload(); } catch (e) { toast(errorText(e, t)); } };
  const revoke = async (id: string) => { try { await api(`/auth/sessions/${id}`, { method: "DELETE" }); sessions.reload(); } catch (e) { toast(errorText(e, t)); } };
  const logoutAll = async () => { try { await api("/auth/logout-all", { method: "POST" }); } catch { /* */ } await logout(); };
  const v = s.data?.settings;
  return (
    <Screen>
      <Header title={t("settings.title")} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: S(2), gap: S(3), paddingBottom: S(6) }}>
        <Section title={t("appearance.title")}>
          <Choice<AppearancePref> value={pref} options={[{ key: "dark", label: t("appearance.dark") }, { key: "light", label: t("appearance.light") }, { key: "system", label: t("appearance.system") }]} onChange={setPref} />
        </Section>
        <Section title={t("appearance.motion")}>
          <Choice<MotionPref> value={motion.pref} options={[{ key: "system", label: t("appearance.motionSystem") }, { key: "reduced", label: t("appearance.motionReduced") }]} onChange={motion.setPref} />
          <Txt variant="faint" style={{ paddingHorizontal: S(1.5), paddingBottom: S(1.5) }} accessibilityLiveRegion="polite">{motion.system ? t("appearance.motionSystemOn") : t("appearance.motionHint")}</Txt>
        </Section>
        <Section title={t("common.language")}>
          <Choice value={locale} options={LOCALES.map((l) => ({ key: l.code, label: l.label }))} onChange={changeLocale} />
        </Section>
        <Section title={t("settings.account")}>
          <Toggle label={t("settings.privateAccount")} value={!!user?.isPrivate} onChange={setPrivate} />
        </Section>
        {s.loading && !v ? <Loading /> : s.error && !v ? <ErrorState error={s.error} onRetry={s.reload} /> : v && <>
          <Section title={t("settings.privacy")}>
            <Toggle label={t("settings.showOnline")} value={v.showOnline} onChange={(x) => save({ showOnline: x })} />
            <Toggle label={t("settings.showLastSeen")} value={v.showLastSeen} onChange={(x) => save({ showLastSeen: x })} />
            <Toggle label={t("settings.readReceipts")} value={v.readReceipts} onChange={(x) => save({ readReceipts: x })} />
            <Toggle label={t("settings.personalization")} hint={t("settings.personalizationHint")} value={v.personalization} onChange={(x) => save({ personalization: x })} />
            <Toggle label={t("settings.adPersonalization")} value={v.adPersonalization} onChange={(x) => save({ adPersonalization: x })} />
            <Toggle label={t("settings.sensitiveFilter")} value={v.sensitiveContentFilter} onChange={(x) => save({ sensitiveContentFilter: x })} />
            <View style={{ paddingTop: S(1.5), paddingHorizontal: S(1.5) }}><Txt>{t("settings.whoCanMessage")}</Txt></View>
            <Choice value={v.messagesFrom} options={["everyone", "following", "friends", "none"].map((k) => ({ key: k, label: t(`settings.msgFrom.${k}`) }))} onChange={(x) => save({ messagesFrom: x })} />
          </Section>
          <Section title={t("settings.notifications")}>
            {NOTIF_PREFS.map(({ category, label }) => <Toggle key={category} label={t(`settings.notif.${label}`)} value={v.notificationPrefs[category] !== false} onChange={(x) => save({ notificationPrefs: { ...v.notificationPrefs, [category]: x } })} />)}
          </Section>
        </>}
        <Section title={t("settings.sessions")}>
          {sessions.loading && !sessions.data ? <Loading /> : sessions.error ? <ErrorState error={sessions.error} onRetry={sessions.reload} /> : sessions.data?.items.map((x) => (
            <Row key={x.id} style={{ padding: S(1.5), justifyContent: "space-between" }}>
              <View style={{ flex: 1 }}><Txt>{x.deviceName ?? x.userAgent?.slice(0, 40) ?? "—"}</Txt><Txt variant="faint">{x.current ? t("settings.current") : fmtDate(x.lastUsedAt, locale)}</Txt></View>
              {!x.current && <Button small kind="ghost" title={t("settings.revoke")} onPress={() => revoke(x.id)} />}
            </Row>
          ))}
        </Section>
        <Section title={t("settings.security")}>
          <View style={{ padding: S(1.5), gap: S(1) }}>
            <Txt variant="muted">{t("mobile.securityOnWeb")}</Txt>
            <Button kind="ghost" small title={t("mobile.openWebSettings")} onPress={() => Linking.openURL(`${WEB_URL}/settings`)} />
          </View>
        </Section>
        <Section title={t("site.legal")}>
          {(["about", "privacy", "terms", "community-guidelines"] as const).map((p) => (
            <Pressable key={p} onPress={() => Linking.openURL(`${WEB_URL}/p/${p}`)} accessibilityRole="link" style={{ padding: S(1.5) }}><Txt style={{ color: C.blue }}>{t(`site.pages.${p}`)}</Txt></Pressable>
          ))}
        </Section>
        <Button kind="ghost" icon="logout" title={t("nav.logout")} onPress={logout} />
        <Button kind="plain" title={t("settings.logoutAll")} onPress={logoutAll} />
        <Section title={t("settings.danger")}><DeleteAccount /></Section>
        <Txt variant="faint" style={{ textAlign: "center" }}>WHSTO {Constants.expoConfig?.version ?? ""} · www.whsto.com</Txt>
      </ScrollView>
    </Screen>
  );
}
