/**
 * الهوية والاكتشاف (التطبيق): الجنس، مكتبة صور WHSTO (معرض/كاميرا مع القص)، الدولة وطلب تغييرها،
 * نطاق انتشار المحتوى، «أصدقاء قد تعرفهم»، مزامنة جهات الاتصال، وصور حالات الحساب.
 * نفس واجهات الخادم التي يستخدمها الموقع (components/Identity.tsx في الويب).
 */
import { useEffect, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { router } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { getLocales } from "expo-localization";
import { fmtDate } from "@whsto/i18n";
import { abs, api, uploadUri, waitReady } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { useAsync } from "../lib/useAsync";
import { checkFile, fileFromAsset, getLimits } from "../lib/media";
import { confirmAction } from "../lib/confirm";
import { C, R, S } from "../lib/theme";
import { Avatar, Button, Card, Chip, Empty, ErrorState, Field, Loading, Row, Sheet, SwitchRow, Tabs, Txt, Verified, useToast } from "./ui";
import { Icon } from "./Icon";

export type Gender = "male" | "female" | "unspecified";
export const GENDERS: Gender[] = ["male", "female", "unspecified"];

/** منطقة الجهاز (من إعدادات الهاتف) — تُرسل عند التسجيل فقط، والخادم يفضّل دولة الشبكة */
export function deviceRegion(): string | undefined {
  try {
    for (const l of getLocales()) if (l.regionCode && /^[A-Z]{2}$/.test(l.regionCode)) return l.regionCode;
  } catch { /* */ }
  return undefined;
}

export function GenderPicker({ value, onChange, testID = "gender" }: { value: Gender | null; onChange: (g: Gender) => void; testID?: string }) {
  const { t } = useI18n();
  return (
    <Row gap={1} style={{ flexWrap: "wrap" }} accessibilityRole="radiogroup" accessibilityLabel={t("idn.gender.title")} testID={`${testID}-picker`}>
      {GENDERS.map((g) => (
        <View key={g} testID={`${testID}-${g}`}><Chip label={t(`idn.gender.${g}`)} icon={g === "male" ? "user" : g === "female" ? "heart" : "shield"} active={value === g} onPress={() => onChange(g)} /></View>
      ))}
    </Row>
  );
}

function CardTitle({ children }: { children: ReactNode }) {
  return <Txt variant="label" accessibilityRole="header">{children}</Txt>;
}

// ───────── صورة البروفايل ─────────
type Asset = { id: string; url: string; category: "male" | "female" | "neutral" };
/** اختيار صورة البروفايل: مكتبة WHSTO، عشوائية، من المعرض أو الكاميرا مع القص المربع، أو الحذف والعودة للافتراضية */
export function AvatarPicker({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { user, reload } = useAuth();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const g = (user as { gender?: Gender | null } | null)?.gender;
  const [cat, setCat] = useState<Asset["category"]>(g === "female" ? "female" : g === "male" ? "male" : "neutral");
  const lib = useAsync(() => api<{ items: Asset[] }>("/avatars/library"), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>, msg = t("idn.avatar.saved")) => {
    setBusy(key);
    try { await fn(); await reload(); toast(msg); onClose(); } catch (x) { toast(errorText(x, t)); } finally { setBusy(null); setPct(null); }
  };
  const pick = async (from: "gallery" | "camera") => {
    const perm = from === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { toast(t(from === "camera" ? "upload.cameraDenied" : "mobile.photosDenied")); return; }
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.85, cameraType: ImagePicker.CameraType.front };
    const r = from === "camera" ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (r.canceled) return;
    const file = fileFromAsset(r.assets[0]);
    const bad = checkFile(file, "avatar", await getLimits());
    if (bad) { toast(errorText(bad, t)); return; }
    await run("upload", async () => {
      setPct(0);
      const up = await uploadUri(file, { purpose: "avatar" }, { onProgress: setPct });
      await waitReady(up.media.id);
      await api("/me/profile", { method: "PATCH", body: { avatarMediaId: up.media.id } });
    });
  };
  const items = (lib.data?.items ?? []).filter((a) => a.category === cat);
  const cols = width >= 600 ? 6 : 4;
  // عرض اللوحة الفعلي (حواف S(2) من كل جهة) مع هامش أمان لتقريب البكسلات حتى يبقى الصف كاملاً
  const [gridW, setGridW] = useState(Math.min(width, 640) - S(4));
  const size = Math.floor((gridW - S(1) * (cols - 1)) / cols) - 1;
  const actions: { key: string; icon: string; label: string; onPress: () => void; testID: string; danger?: boolean }[] = [
    { key: "random", icon: "refresh", label: t("idn.avatar.random"), testID: "avatar-random", onPress: () => run("random", () => api("/me/avatar/random", { method: "POST" })) },
    { key: "gallery", icon: "image", label: t("idn.avatar.upload"), testID: "avatar-upload", onPress: () => void pick("gallery") },
    { key: "camera", icon: "camera", label: t("idn.avatar.camera"), testID: "avatar-camera", onPress: () => void pick("camera") },
    { key: "remove", icon: "trash", label: t("idn.avatar.remove"), testID: "avatar-remove", danger: true, onPress: () => run("remove", () => api("/me/avatar", { method: "DELETE" }), t("idn.avatar.removed")) },
  ];
  return (
    <Sheet title={t("idn.avatar.title")} onClose={onClose}>
      <View testID="avatar-picker" style={{ gap: S(1.5) }}>
        <Row gap={1.5}>
          <Avatar uri={user?.avatarUrl} name={user?.displayName} size={64} />
          <Txt variant="muted" style={{ flex: 1 }}>{pct !== null ? t("upload.uploading", { p: Math.round(pct * 100) }) : t("idn.avatar.hint")}</Txt>
        </Row>
        <Row gap={1} style={{ flexWrap: "wrap" }}>
          {actions.map((a) => (
            <Pressable key={a.key} testID={a.testID} disabled={!!busy} onPress={a.onPress} accessibilityRole="button" accessibilityLabel={a.label}
              style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, height: 38, paddingHorizontal: S(1.5), borderRadius: R.pill, borderWidth: 1, borderColor: C.border, backgroundColor: pressed ? C.surface2 : "transparent", opacity: busy && busy !== a.key ? 0.5 : 1 })}>
              <Icon name={a.icon} size={16} color={a.danger ? C.danger : C.text} /><Txt variant="small" style={{ color: a.danger ? C.danger : C.text }}>{busy === a.key ? "…" : a.label}</Txt>
            </Pressable>
          ))}
        </Row>
        <View style={{ marginHorizontal: -S(2) }}>
          <Tabs value={cat} onChange={setCat} items={[{ key: "male", label: t("idn.avatar.male") }, { key: "female", label: t("idn.avatar.female") }, { key: "neutral", label: t("idn.avatar.neutral") }]} />
        </View>
        {lib.error ? <ErrorState error={lib.error} onRetry={lib.reload} /> : lib.loading && !lib.data ? <Loading /> : (
          <View testID="avatar-grid" onLayout={(e) => setGridW(e.nativeEvent.layout.width)} style={{ flexDirection: "row", flexWrap: "wrap", gap: S(1) }}>
            {items.map((a) => {
              const on = user?.avatarUrl === a.url;
              return (
                <Pressable key={a.id} testID="avatar-option" disabled={!!busy} onPress={() => run(a.id, () => api("/me/avatar/library", { method: "POST", body: { assetId: a.id } }))}
                  accessibilityRole="imagebutton" accessibilityLabel={t("idn.avatar.library")} accessibilityState={{ selected: on }}
                  style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", borderWidth: on ? 3 : 0, borderColor: C.gold, opacity: busy && busy !== a.id ? 0.5 : 1 }}>
                  <Image source={{ uri: a.url }} style={{ width: "100%", height: "100%" }} contentFit="cover" transition={150} recyclingKey={a.id} />
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
    </Sheet>
  );
}

// ───────── الدول ─────────
export type Country = { code: string; name: string; flag: string };
let countriesCache: { locale: string; items: Country[] } | null = null;
export function useCountries() {
  const { locale } = useI18n();
  return useAsync(async () => {
    if (countriesCache?.locale === locale) return countriesCache.items;
    const r = await api<{ items: Country[] }>("/countries", { query: { locale } });
    countriesCache = { locale, items: r.items };
    return r.items;
  }, [locale]);
}

type CountryReq = { id: string; toCountry: string; fromCountry: string | null; reason: string; status: string; reviewNote: string | null; createdAt: string; decidedAt: string | null };
type CountryInfo = { country: string | null; source: string | null; name: string | null; requests: CountryReq[] };
const statusColor = (s: string) => (s === "approved" ? C.success : s === "rejected" ? C.danger : s === "needs_info" ? C.gold : C.violet);
function Badge({ label, color, testID }: { label: string; color: string; testID?: string }) {
  return <View testID={testID} style={{ paddingHorizontal: 10, paddingVertical: 3, borderRadius: R.pill, backgroundColor: color + "26", borderWidth: 1, borderColor: color + "66" }}><Txt variant="small" style={{ color }}>{label}</Txt></View>;
}

export function CountryCard() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<CountryInfo>("/me/country"), []);
  const cs = useCountries();
  const [open, setOpen] = useState(false);
  const nameOf = (c: string | null) => (c ? cs.data?.find((x) => x.code === c) : undefined);
  const detect = async () => { try { await api("/me/country/detect", { body: { deviceRegion: deviceRegion() } }); s.reload(); } catch (x) { toast(errorText(x, t)); } };
  const d = s.data;
  const pending = d?.requests.find((r) => r.status === "pending");
  const cur = nameOf(d?.country ?? null);
  return (
    <Card style={{ gap: S(1) }}>
      <View testID="country-card" style={{ gap: S(1) }}>
        <CardTitle>{t("idn.country.title")}</CardTitle>
        {s.error && !d ? <ErrorState error={s.error} onRetry={s.reload} /> : !d ? <Loading /> : <>
          <Row style={{ justifyContent: "space-between" }}>
            <Txt variant="muted">{t("idn.country.current")}</Txt>
            <Txt variant="bold" testID="country-current">{cur ? `${cur.flag} ${cur.name}` : d.name ?? t("idn.country.none")}</Txt>
          </Row>
          {d.source && <Txt variant="faint">{t(`idn.country.source.${d.source}`)}</Txt>}
          <Txt variant="faint">{t("idn.country.hint")}</Txt>
          {!d.country && <Button small kind="ghost" title={t("idn.country.detect")} onPress={detect} />}
          {d.country && !pending && <Button small kind="ghost" icon="globe" title={t("idn.country.request")} onPress={() => setOpen(true)} testID="country-request-open" />}
          {d.requests.length > 0 && (
            <View style={{ gap: S(1), marginTop: S(0.5) }}>
              <Txt variant="muted">{t("idn.country.history")}</Txt>
              {d.requests.map((r) => (
                <View key={r.id} testID="country-request" style={{ gap: 4, paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.border }}>
                  <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={1}>
                    <Txt variant="small" style={{ flexShrink: 1 }}>{nameOf(r.fromCountry)?.flag ?? "—"} → {nameOf(r.toCountry)?.flag} {nameOf(r.toCountry)?.name ?? r.toCountry}</Txt>
                    <Badge label={t(`idn.country.status.${r.status}`)} color={statusColor(r.status)} testID="country-request-status" />
                  </Row>
                  <Txt variant="faint">{fmtDate(r.createdAt, locale)}</Txt>
                  {r.reviewNote && <Txt variant="faint">{t("idn.country.note")}: {r.reviewNote}</Txt>}
                  {r.status === "pending" && <Txt variant="small" style={{ color: C.danger }} accessibilityRole="button" onPress={async () => { await api(`/me/country-requests/${r.id}`, { method: "DELETE" }).catch(() => {}); s.reload(); }}>{t("idn.country.cancel")}</Txt>}
                </View>
              ))}
            </View>
          )}
        </>}
      </View>
      {open && d && <CountryRequestSheet exclude={d.country} onClose={() => setOpen(false)} onSent={() => { setOpen(false); s.reload(); }} />}
    </Card>
  );
}

function CountryRequestSheet({ exclude, onClose, onSent }: { exclude: string | null; onClose: () => void; onSent: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const cs = useCountries();
  const [q, setQ] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const list = (cs.data ?? []).filter((c) => c.code !== exclude && (!q || c.name.toLowerCase().includes(q.toLowerCase()) || c.code.toLowerCase() === q.toLowerCase()));
  const sel = cs.data?.find((c) => c.code === to);
  const submit = async () => {
    setBusy(true);
    try { await api("/me/country-requests", { body: { toCountry: to, reason: reason.trim() } }); toast(t("idn.country.sent")); onSent(); }
    catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("idn.country.request")} onClose={onClose}>
      <Field label={t("idn.country.newCountry")} value={q} onChangeText={setQ} placeholder={t("idn.country.search")} icon="search" testID="country-search" />
      <View style={{ maxHeight: 220, borderWidth: 1, borderColor: C.border, borderRadius: R.md, overflow: "hidden" }}>
        {cs.loading && !cs.data ? <Loading /> : (
          <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
            {list.slice(0, 80).map((c) => (
              <Pressable key={c.code} testID={`country-opt-${c.code}`} onPress={() => setTo(c.code)} accessibilityRole="radio" accessibilityState={{ checked: to === c.code }}
                style={{ paddingHorizontal: S(1.5), paddingVertical: S(1.1), backgroundColor: to === c.code ? C.purple + "33" : "transparent" }}>
                <Txt>{c.flag}  {c.name}</Txt>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </View>
      {sel && <Txt variant="bold">{sel.flag} {sel.name}</Txt>}
      <Field label={t("idn.country.reason")} hint={t("idn.country.reasonHint")} value={reason} onChangeText={setReason} multiline maxLength={1000} style={{ minHeight: 90, textAlignVertical: "top", paddingTop: S(1.5) }} testID="country-reason" />
      <Button title={t("idn.country.submit")} loading={busy} disabled={busy || !to || reason.trim().length < 10} onPress={submit} testID="country-request-send" />
    </Sheet>
  );
}

export function GenderCard() {
  const { t, locale } = useI18n();
  const { user, reload } = useAuth();
  const toast = useToast();
  const g = (user as { gender?: Gender | null } | null)?.gender ?? null;
  const save = async (v: Gender) => {
    if (v === g) return;
    try { await api("/me/gender", { method: "PATCH", body: { gender: v } }); await reload(); toast(t("idn.gender.saved")); }
    catch (x) {
      const nextAt = (x as { details?: { nextAt?: string } }).details?.nextAt;
      toast(nextAt ? t("idn.gender.cooldown", { date: fmtDate(nextAt, locale) }) : errorText(x, t));
    }
  };
  return (
    <Card style={{ gap: S(1) }}>
      <View testID="gender-card" style={{ gap: S(1) }}>
        <CardTitle>{t("idn.gender.title")}</CardTitle>
        <GenderPicker value={g} onChange={save} testID="settings-gender" />
        <Txt variant="faint">{t("idn.gender.hint")}</Txt>
      </View>
    </Card>
  );
}

export type FeedScope = { local: boolean; regional: boolean; global: boolean; language: boolean };
export function FeedScopeSection({ value, onSave }: { value: FeedScope; onSave: (v: FeedScope) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const set = (k: keyof FeedScope, on: boolean) => {
    const next = { ...value, [k]: on };
    if (!next.local && !next.regional && !next.global) { toast(t("idn.feed.atLeastOne")); return; }
    onSave(next);
  };
  return (
    <View testID="feed-scope">
      <Txt variant="faint" style={{ padding: S(1.5), paddingBottom: 0 }}>{t("idn.feed.hint")}</Txt>
      {(["local", "regional", "global", "language"] as const).map((k) => (
        <View key={k} testID={`scope-${k}`}><SwitchRow label={t(`idn.feed.${k}`)} hint={t(`idn.feed.${k}Hint`)} value={value[k]} onChange={(v) => set(k, v)} style={{ padding: S(1.5), minHeight: 56 }} /></View>
      ))}
    </View>
  );
}

// ───────── مزامنة جهات الاتصال (التطبيق فقط: المتصفح لا يتيح قراءة جهات الاتصال) ─────────
type ContactsState = { enabled: boolean; syncedAt: string | null; matches: number; stored: number };
export function ContactsSyncSection() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<ContactsState>("/me/contacts"), []);
  const [busy, setBusy] = useState(false);
  const sync = async () => {
    if (Platform.OS === "web") { toast(t("idn.contacts.onlyApp")); return; }
    if (!(await confirmAction(t("idn.contacts.consentTitle"), t("idn.contacts.consentBody"), t("idn.contacts.agree"), t("common.cancel")))) return;
    setBusy(true);
    try {
      const Contacts = await import("expo-contacts");
      const perm = await Contacts.requestPermissionsAsync();
      if (perm.status !== "granted") { toast(t("idn.contacts.permissionDenied")); return; }
      const { data } = await Contacts.getContactsAsync({ fields: [Contacts.Fields.PhoneNumbers] });
      const phones = [...new Set(data.flatMap((c) => (c.phoneNumbers ?? []).map((p) => (p.number ?? "").trim())).filter((p) => p.replace(/\D/g, "").length >= 6))].slice(0, 3000);
      const r = await api<{ matches: number }>("/me/contacts/sync", { body: { consent: true, phones } });
      toast(t("idn.contacts.synced", { n: r.matches }));
      s.reload();
    } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const stop = async () => {
    setBusy(true);
    try { await api("/me/contacts", { method: "DELETE" }); toast(t("idn.contacts.disabled")); s.reload(); } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const d = s.data;
  return (
    <View testID="contacts-sync" style={{ padding: S(1.5), gap: S(1) }}>
      <Txt>{t("idn.contacts.hint")}</Txt>
      <Txt variant="faint">{t("idn.contacts.privacy")}</Txt>
      {s.error && !d ? <ErrorState error={s.error} onRetry={s.reload} /> : !d ? <Loading /> : <>
        {d.enabled && d.syncedAt && <Txt variant="muted" testID="contacts-status">{t("idn.contacts.lastSync", { date: fmtDate(d.syncedAt, locale) })} · {t("idn.contacts.synced", { n: d.matches })}</Txt>}
        <Button small title={busy ? t("idn.contacts.syncing") : t("idn.contacts.enable")} icon="users" loading={busy} disabled={busy} onPress={sync} testID="contacts-sync-btn" />
        {d.enabled && <Button small kind="ghost" title={t("idn.contacts.disable")} disabled={busy} onPress={stop} testID="contacts-stop" />}
      </>}
    </View>
  );
}

// ───────── أصدقاء قد تعرفهم ─────────
type Sug = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null; country: string | null; countryName: string | null; reason: string; mutualCount: number; mutuals: { id: string; displayName: string; avatarUrl: string | null }[]; friendPending: boolean; isPrivate: boolean };
const flag = (c: string | null) => (c ? c.toUpperCase().replace(/./g, (ch) => String.fromCodePoint(127397 + ch.charCodeAt(0))) : "");
export function PeopleYouMayKnow({ limit = 12 }: { limit?: number }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const [scope, setScope] = useState<"all" | "local" | "international">("all");
  const s = useAsync(() => api<{ items: Sug[] }>("/suggestions/people", { query: { scope, limit: String(limit), locale } }), [scope, locale]);
  const [state, setState] = useState<Record<string, "followed" | "requested" | "hidden">>({});
  const act = async (id: string, kind: "follow" | "friend" | "hide") => {
    try {
      if (kind === "follow") { await api(`/users/${id}/follow`, { method: "POST" }); setState((x) => ({ ...x, [id]: "followed" })); }
      else if (kind === "friend") { await api(`/friends/${id}/request`, { method: "POST" }); setState((x) => ({ ...x, [id]: "requested" })); }
      else { await api(`/suggestions/${id}/dismiss`, { method: "POST" }); setState((x) => ({ ...x, [id]: "hidden" })); toast(t("idn.sugg.hidden")); }
    } catch (x) { toast(errorText(x, t)); }
  };
  const items = (s.data?.items ?? []).filter((x) => state[x.id] !== "hidden");
  const cols = width >= 700 ? 3 : 2;
  const cw = Math.floor((width - S(2) * 2 - S(1) * (cols - 1)) / cols);
  return (
    <View testID="pymk" style={{ gap: S(1) }}>
      <Txt variant="title" accessibilityRole="header" style={{ paddingHorizontal: S(2) }}>{t("idn.sugg.title")}</Txt>
      <Tabs value={scope} onChange={setScope} items={[{ key: "all", label: t("idn.sugg.scope.all") }, { key: "local", label: t("idn.sugg.scope.local") }, { key: "international", label: t("idn.sugg.scope.international") }]} />
      {s.error && !s.data ? <ErrorState error={s.error} onRetry={s.reload} /> : s.loading && !s.data ? <Loading /> : items.length === 0 ? <Empty icon="users" title={t("idn.sugg.empty")} /> : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: S(1), paddingHorizontal: S(2) }}>
          {items.map((u) => (
            <Card key={u.id} style={{ width: cw, alignItems: "center", gap: 4, paddingHorizontal: S(1), paddingTop: S(2), paddingBottom: S(1.25) }}>
              <View testID="pymk-card" style={{ alignItems: "center", gap: 4, width: "100%" }}>
                <Pressable testID="pymk-hide" onPress={() => act(u.id, "hide")} hitSlop={10} accessibilityRole="button" accessibilityLabel={t("idn.sugg.hide")} style={{ position: "absolute", top: -S(1), end: 0 }}>
                  <Icon name="x" size={16} color={C.muted} />
                </Pressable>
                <Pressable onPress={() => router.push(`/u/${u.username}`)} accessibilityRole="button" accessibilityLabel={u.displayName}><Avatar uri={u.avatarUrl} name={u.displayName} size={64} userId={u.id} /></Pressable>
                <Row gap={0.5} style={{ maxWidth: "100%" }}><Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{u.displayName}</Txt><Verified type={u.verifiedType} /></Row>
                <Txt variant="faint" numberOfLines={1} style={{ writingDirection: "ltr" }}>@{u.username}</Txt>
                {u.country && <Txt variant="small" numberOfLines={1} testID="pymk-country">{flag(u.country)} {u.countryName}</Txt>}
                <Txt variant="faint" numberOfLines={2} style={{ textAlign: "center" }} testID="pymk-reason">{u.mutualCount > 0 ? t("idn.sugg.mutual", { n: u.mutualCount }) : t(`idn.sugg.reasons.${u.reason}`)}</Txt>
                {u.mutuals.length > 0 && <Row gap={0}>{u.mutuals.map((m) => <View key={m.id} style={{ marginStart: -6 }}><Avatar uri={m.avatarUrl} name={m.displayName} size={20} /></View>)}</Row>}
                <View style={{ width: "100%", gap: 6, marginTop: 4 }}>
                  <Button small full title={state[u.id] === "followed" ? "✓" : t("idn.sugg.follow")} disabled={state[u.id] === "followed"} onPress={() => act(u.id, "follow")} testID="pymk-follow" />
                  <Button small full kind="ghost" title={state[u.id] === "requested" || u.friendPending ? t("idn.sugg.requested") : t("idn.sugg.addFriend")} disabled={state[u.id] === "requested" || u.friendPending} onPress={() => act(u.id, "friend")} testID="pymk-friend" />
                </View>
              </View>
            </Card>
          ))}
        </View>
      )}
    </View>
  );
}

// ───────── صور حالات الحساب ─────────
export type AccountStateKey = "closed" | "deleted" | "banned" | "disabled" | "private" | "blocked" | "review" | "suspended" | "locked" | "restricted" | "session_expired" | "access_denied";
let statusCache: Promise<Record<string, string>> | null = null;
const statusImages = () => (statusCache ??= api<{ items: Record<string, string> }>("/account-status-assets").then((r) => r.items).catch(() => { statusCache = null; return {} as Record<string, string>; }));
export function AccountState({ state, until, action, compact }: { state: AccountStateKey; until?: string | null; action?: ReactNode; compact?: boolean }) {
  const { t, locale } = useI18n();
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { let on = true; void statusImages().then((m) => on && setSrc(m[state] ?? abs(`/static/account-status/${state}.webp`) ?? null)); return () => { on = false; }; }, [state]);
  const size = compact ? 140 : 200;
  return (
    <View testID="account-state" style={{ alignItems: "center", gap: S(1), padding: compact ? S(1.5) : S(3) }}>
      {src ? <Image source={{ uri: src }} style={{ width: size, height: size, borderRadius: 24 }} contentFit="cover" accessibilityIgnoresInvertColors /> : <View style={{ width: size, height: size }} />}
      <Txt variant="title" style={{ textAlign: "center" }} testID={`account-state-${state}`}>{t(`idn.state.${state}.t`)}</Txt>
      <Txt variant="muted" style={{ textAlign: "center", maxWidth: 360 }}>{t(`idn.state.${state}.d`)}</Txt>
      {until && <Txt variant="faint">{t("idn.state.until", { date: fmtDate(until, locale) })}</Txt>}
      {action}
    </View>
  );
}
export function stateFromError(code: string | undefined | null): AccountStateKey | null {
  switch (code) {
    case "account_banned": return "banned";
    case "account_suspended": return "suspended";
    case "account_deleted": return "deleted";
    case "account_locked": case "too_many_attempts": return "locked";
    case "blocked": return "blocked";
    case "forbidden": case "missing_permission": return "access_denied";
    default: return null;
  }
}
