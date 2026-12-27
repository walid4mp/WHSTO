import { BlockedSection, ContactSection, PasswordSection } from "../components/AccountSettings";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Linking, Pressable, ScrollView, TextInput, View } from "react-native";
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
import { Button, Card, Chip, ErrorState, Field, Header, Loading, Notice, Row, Screen, SwitchRow, Txt, useToast } from "../components/ui";
import { C, FONT, R, S } from "../lib/theme";
import { useAppearance, type AppearancePref } from "../lib/appearance";
import { useMotion, type MotionPref } from "../lib/motion";
import { Pressy } from "../components/motion";
import { Icon } from "../components/Icon";
import { PushTest } from "../components/PushTest";
import { ChatLockSettings } from "../components/chat/Collab";
import { ContactsSyncSection, CountryCard, FeedScopeSection, GenderCard, type FeedScope } from "../components/Identity";
import { MESSAGE_TONES, NOTIFICATION_TONES, RINGTONES, playSound, playUri, setTonePrefs, type MessageTone, type NotificationTone, type Ringtone } from "../lib/tones";
import { CUSTOM_SUPPORTED, CUSTOM_TONE_MAX, clearCustomTone, customTone, loadCustomTones, pickCustomTone, type CustomKind } from "../lib/customTones";

type Settings = { showOnline: boolean; showLastSeen: boolean; readReceipts: boolean; messagesFrom: string; commentsFrom?: string; mentionsFrom?: string; personalization: boolean; sensitiveContentFilter: boolean; shareFriendActivity: boolean; adPersonalization: boolean; notificationPrefs: Record<string, boolean>; ringtone?: Ringtone; messageTone?: MessageTone; notificationTone?: NotificationTone; vibrate?: boolean; feedScope?: FeedScope; suggestNotifications?: boolean; showTyping?: boolean; presenceStatus?: "auto" | "busy" | "dnd" | "calls"; presenceText?: string | null; presenceUntil?: string | null; defaultDisappearingSeconds?: number | null; profileVisits?: boolean; hideSignupCountry?: boolean; pushPreviews?: boolean };
type Sess = { id: string; deviceName: string | null; userAgent: string | null; lastUsedAt: string; current: boolean };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <View style={{ gap: S(1) }}><Txt variant="muted" accessibilityRole="header">{title}</Txt><Card style={{ padding: 0 }}>{children}</Card></View>;
}
function Toggle(p: { label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return <SwitchRow {...p} style={{ padding: S(1.5), minHeight: 56 }} />;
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

function PreviewBtn({ on, disabled, onPress }: { on: boolean; disabled?: boolean; onPress: () => void }) {
  const { t } = useI18n();
  return (
    <Pressable disabled={disabled} onPress={onPress} accessibilityRole="button" accessibilityLabel={on ? t("chat.stopTone") : t("chat.previewTone")} hitSlop={8}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, marginHorizontal: S(1.5), opacity: disabled ? 0.4 : 1 }}>
      <Icon name={on ? "pause" : "play"} size={16} color={C.violet} /><Txt variant="small" style={{ color: C.violet }}>{on ? t("chat.stopTone") : t("chat.previewTone")}</Txt>
    </Pressable>
  );
}
/** الأصوات والاهتزاز: نغمة المكالمات، نغمة الرسائل، والاهتزاز، مع معاينة قبل الحفظ (تُحفظ في الحساب وتتبعك على كل أجهزتك) */
function SoundPrefs({ v, save }: { v: Settings; save: (p: Partial<Settings>) => void }) {
  const { t } = useI18n();
  const ring = v.ringtone ?? "whsto", tone = v.messageTone ?? "pop", notif = v.notificationTone ?? "glass";
  const [playing, setPlaying] = useState<string | null>(null);
  const h = useRef<{ stop: () => void } | null>(null);
  const stop = () => { h.current?.stop(); h.current = null; setPlaying(null); };
  useEffect(() => () => h.current?.stop(), []);
  const preview = (file: string, uri?: string) => {
    if (playing === file) { stop(); return; }
    stop();
    h.current = uri ? playUri(uri) : playSound(file);
    setPlaying(file);
    setTimeout(() => setPlaying((p) => (p === file ? null : p)), 3500);
  };
  const set = (p: Partial<Settings>) => { setTonePrefs(p as never); save(p); };
  return (
    <View testID="sound-prefs">
      <View style={{ paddingTop: S(1.5), paddingHorizontal: S(1.5) }}><Txt>{t("chat.ringtone")}</Txt></View>
      <Choice<Ringtone> value={ring} options={RINGTONES.map((k) => ({ key: k, label: t(`chat.ring_${k}`) }))} onChange={(x) => set({ ringtone: x })} />
      <PreviewBtn on={playing === `ring-${ring}`} disabled={ring === "silent"} onPress={() => preview(`ring-${ring}`)} />
      <View style={{ paddingTop: S(1.5), paddingHorizontal: S(1.5) }}><Txt>{t("chat.messageTone")}</Txt></View>
      <Choice<MessageTone> value={tone} options={MESSAGE_TONES.map((k) => ({ key: k, label: t(`chat.tone_${k}`) }))} onChange={(x) => set({ messageTone: x })} />
      <PreviewBtn on={playing === `msg-${tone}`} disabled={tone === "none"} onPress={() => preview(`msg-${tone}`)} />
      <View style={{ paddingTop: S(1.5), paddingHorizontal: S(1.5) }}><Txt>{t("chat.notificationTone")}</Txt></View>
      <Choice<NotificationTone> value={notif} options={NOTIFICATION_TONES.map((k) => ({ key: k, label: t(`chat.notif_${k}`) }))} onChange={(x) => set({ notificationTone: x })} />
      <PreviewBtn on={playing === `notif-${notif}`} disabled={notif === "none"} onPress={() => preview(`notif-${notif}`)} />
      <Toggle label={t("chat.vibrate")} value={v.vibrate !== false} onChange={(x) => set({ vibrate: x })} />
      {CUSTOM_SUPPORTED && <CustomTones playing={playing} preview={preview} />}
    </View>
  );
}

/** نغمة من ملف على الجهاز يختاره المستخدم بنفسه؛ تُنسخ داخل التطبيق ولا تُرفع إلى الخادم */
function CustomTones({ playing, preview }: { playing: string | null; preview: (key: string, uri?: string) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [, force] = useState(0);
  useEffect(() => { void loadCustomTones().then(() => force((x) => x + 1)); }, []);
  const pick = async (k: CustomKind) => {
    const r = await pickCustomTone(k);
    if (r === "ok") toast(t("chat.customSaved"));
    else if (r === "type") toast(t("chat.customType"));
    else if (r === "size") toast(t("chat.customSize", { mb: CUSTOM_TONE_MAX / 1048576 }));
    else if (r === "error") toast(t("chat.customError"));
    force((x) => x + 1);
  };
  return (
    <View testID="custom-tones" style={{ paddingHorizontal: S(1.5), paddingTop: S(1.5), gap: S(0.75) }}>
      <Txt variant="bold">{t("chat.customTone")}</Txt>
      <Txt variant="faint">{t("chat.customHint")}</Txt>
      {(["ring", "msg"] as const).map((k) => {
        const c = customTone(k);
        return (
          <View key={k} style={{ gap: S(0.5) }}>
            <Txt variant="small">{t(k === "ring" ? "chat.ringtone" : "chat.messageTone")}: {c?.name ?? t("chat.customNone")}</Txt>
            <Row gap={0.75} style={{ flexWrap: "wrap" }}>
              <Button small kind="secondary" title={t("chat.customPick")} onPress={() => pick(k)} />
              {c && <Button small kind="ghost" title={playing === `c-${k}` ? t("chat.stopTone") : t("chat.previewTone")} onPress={() => preview(`c-${k}`, c.uri)} />}
              {c && <Button small kind="ghost" title={t("chat.customRemove")} onPress={() => { void clearCustomTone(k).then(() => force((x) => x + 1)); }} />}
            </Row>
          </View>
        );
      })}
    </View>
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

/** حالتي: تلقائي/مشغول/عدم الإزعاج مع نص ومدة اختياريين */
function StatusSection({ v, onSaved }: { v: Settings; onSaved: (x: Partial<Settings>) => void }) {
  const { t, locale, rtl } = useI18n();
  const toast = useToast();
  const live = !v.presenceUntil || new Date(v.presenceUntil).getTime() > Date.now();
  const [mode, setMode] = useState<"auto" | "busy" | "dnd" | "calls">(live ? v.presenceStatus ?? "auto" : "auto");
  const [text, setText] = useState(live ? v.presenceText ?? "" : "");
  const [mins, setMins] = useState("0");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api<{ settings: Settings }>("/me/settings", { method: "PATCH", body: { presenceStatus: mode, presenceText: text.trim() || null, presenceMinutes: mode === "auto" && !text.trim() ? null : Number(mins) || null } });
      onSaved(r.settings); toast(t("common.saved"));
    } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  return (
    <View testID="status-card" style={{ gap: S(1.25), padding: S(1.5) }}>
      <Txt variant="faint">{t("tools.statusHint")}</Txt>
      <View testID="status-mode"><Choice value={mode} options={(["auto", "calls", "busy", "dnd"] as const).map((k) => ({ key: k, label: t(`tools.${k}`) }))} onChange={setMode} /></View>
      <TextInput testID="status-text" maxLength={80} value={text} onChangeText={setText} placeholder={t("tools.statusText")} placeholderTextColor={C.faint} accessibilityLabel={t("tools.statusText")}
        style={{ minHeight: 44, borderRadius: R.md, backgroundColor: C.surface2, color: C.text, paddingHorizontal: S(1.5), fontFamily: FONT.regular, textAlign: rtl ? "right" : "left" }} />
      <Txt>{t("tools.statusFor")}</Txt>
      <View testID="status-for"><Choice value={mins} options={[["0", "tools.untilChange"], ["60", "tools.h1"], ["480", "tools.h8"], ["1440", "tools.h24"]].map(([k, l]) => ({ key: k, label: t(l) }))} onChange={setMins} /></View>
      {live && !!v.presenceUntil && (v.presenceStatus !== "auto" || !!v.presenceText) && <Txt variant="faint">⏱ {t("tools.statusUntil", { t: fmtDate(v.presenceUntil, locale) })}</Txt>}
      <Button testID="status-save" title={t("tools.saveStatus")} loading={busy} disabled={busy} onPress={() => void save()} />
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
          <Pressy onPress={() => router.push("/edit-profile")} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: S(1.5) }}>
            <Txt>{t("acct.editProfile")}</Txt><Icon name="chevron" size={18} color={C.muted} />
          </Pressy>
          <Pressy onPress={() => router.push("/verification")} testID="settings-verification" accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: S(1.5) }}>
            <Txt>{t("settings.verification")}</Txt><Icon name="chevron" size={18} color={C.muted} />
          </Pressy>
        </Section>
        <Section title={t("acct.contact")}><ContactSection /></Section>
        <Section title={t("settings.changePassword")}><PasswordSection /></Section>
        <GenderCard />
        <CountryCard />
        {s.loading && !v ? <Loading /> : s.error && !v ? <ErrorState error={s.error} onRetry={s.reload} /> : v && <>
          <Section title={t("tools.status")}><StatusSection v={v} onSaved={(x) => s.setData({ settings: { ...v, ...x } })} /></Section>
          <Section title={t("settings.privacy")}>
            <Toggle label={t("settings.showOnline")} value={v.showOnline} onChange={(x) => save({ showOnline: x })} />
            <Toggle label={t("settings.showLastSeen")} value={v.showLastSeen} onChange={(x) => save({ showLastSeen: x })} />
            <Toggle label={t("settings.readReceipts")} value={v.readReceipts} onChange={(x) => save({ readReceipts: x })} />
            <Toggle label={t("about.settingVisits")} hint={t("about.settingVisitsHint")} value={v.profileVisits !== false} onChange={(x) => save({ profileVisits: x })} />
            <Toggle label={t("about.settingHideCountry")} hint={t("about.settingHideCountryHint")} value={!!v.hideSignupCountry} onChange={(x) => save({ hideSignupCountry: x })} />
            <Toggle label={t("tools.showTyping")} hint={t("tools.showTypingHint")} value={v.showTyping !== false} onChange={(x) => save({ showTyping: x })} />
            <Toggle label={t("settings.personalization")} hint={t("settings.personalizationHint")} value={v.personalization} onChange={(x) => save({ personalization: x })} />
            <Toggle label={t("settings.adPersonalization")} value={v.adPersonalization} onChange={(x) => save({ adPersonalization: x })} />
            <Toggle label={t("settings.sensitiveFilter")} value={v.sensitiveContentFilter} onChange={(x) => save({ sensitiveContentFilter: x })} />
            <Toggle label={t("settings.shareActivity")} value={v.shareFriendActivity} onChange={(x) => save({ shareFriendActivity: x })} />
            <View style={{ paddingTop: S(1.5), paddingHorizontal: S(1.5) }}><Txt>{t("settings.whoCanMessage")}</Txt></View>
            <Choice value={v.messagesFrom} options={["everyone", "following", "friends", "none"].map((k) => ({ key: k, label: t(`settings.msgFrom.${k}`) }))} onChange={(x) => save({ messagesFrom: x })} />
          </Section>
          <Section title={t("tools.defTtl")}>
            <View testID="def-ttl" style={{ padding: S(1.5), gap: S(1) }}>
              <Txt variant="faint">{t("tools.defTtlHint")}</Txt>
              <Row gap={0.75} style={{ flexWrap: "wrap" }}>
                {([[0, "dOff"], [3600, "dHour"], [86400, "dDay"], [604800, "dWeek"]] as const).map(([sec, k]) => (
                  <View key={sec} testID={`def-ttl-${sec}`}><Chip label={t(`chat.${k}`)} active={(v.defaultDisappearingSeconds ?? 0) === sec} onPress={() => save({ defaultDisappearingSeconds: sec || null })} /></View>))}
              </Row>
            </View>
          </Section>
          <Section title={t("safety.title")}>
            <View testID="safety-section">
              <View style={{ paddingTop: S(1.5), paddingHorizontal: S(1.5) }}><Txt>{t("safety.commentsFrom")}</Txt></View>
              <Choice value={v.commentsFrom ?? "everyone"} options={["everyone", "followers", "following", "friends", "none"].map((k) => ({ key: k, label: t(`safety.cf.${k}`) }))} onChange={(x) => save({ commentsFrom: x })} />
              <View style={{ paddingTop: S(1.5), paddingHorizontal: S(1.5) }}><Txt>{t("safety.mentionsFrom")}</Txt></View>
              <Choice value={v.mentionsFrom ?? "everyone"} options={["everyone", "following", "none"].map((k) => ({ key: k, label: t(`safety.mf.${k}`) }))} onChange={(x) => save({ mentionsFrom: x })} />
              <Row gap={1} style={{ padding: S(1.5), flexWrap: "wrap" }}>
                <Button small kind="secondary" title={`${t("safety.lists.restricted")} · ${t("safety.lists.muted")} · ${t("safety.lists.hidden")}`} onPress={() => router.push("/safety")} />
                <Button small kind="ghost" title={t("safety.status.open")} onPress={() => router.push("/account-status")} />
              </Row>
            </View>
          </Section>
          <Section title={t("acct.blocked")}><BlockedSection /></Section>
          <Section title={t("tools.lockTitle")}><View style={{ padding: S(1.5) }}><ChatLockSettings /></View></Section>
          <Section title={t("idn.feed.title")}>
            <FeedScopeSection value={v.feedScope ?? { local: true, regional: true, global: true, language: true }} onSave={(x) => save({ feedScope: x })} />
          </Section>
          <Section title={t("idn.contacts.title")}><ContactsSyncSection /></Section>
          <Section title={t("settings.notifications")}>
            <View testID="suggest-notif"><Toggle label={t("idn.sugg.notify")} hint={t("idn.sugg.notifyHint")} value={v.suggestNotifications !== false} onChange={(x) => save({ suggestNotifications: x })} /></View>
            <View testID="push-previews"><Toggle label={t("notifications.pushPreviews")} hint={t("notifications.pushPreviewsHint")} value={v.pushPreviews === true} onChange={(x) => save({ pushPreviews: x })} /></View>
            {NOTIF_PREFS.map(({ category, label }) => <Toggle key={category} label={t(`settings.notif.${label}`)} value={v.notificationPrefs[category] !== false} onChange={(x) => save({ notificationPrefs: { ...v.notificationPrefs, [category]: x } })} />)}
          </Section>
          <Section title={t("pushTest.title")}><PushTest /></Section>
          <Section title={t("chat.sounds")}><SoundPrefs v={v} save={save} /></Section>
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
