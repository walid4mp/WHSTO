import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { abs, api, uploadUri, waitReady } from "../lib/api";
import { checkFile, fileFromAsset, getLimits } from "../lib/media";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { Avatar, Button, Field, Header, Notice, Screen, SwitchRow, Txt, useToast } from "../components/ui";
import { ProfileDecorEditor } from "../components/ProfileDecorEditor";
import { C, G, R, S } from "../lib/theme";

export default function EditProfile() {
  const { t } = useI18n();
  const { user, reload } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ displayName: user?.displayName ?? "", bio: user?.bio ?? "", website: user?.website ?? "", location: user?.location ?? "", showProfileViews: !!user?.showProfileViews });
  const [avatar, setAvatar] = useState<{ uri: string; mediaId?: string; busy: boolean; p?: number } | null>(null);
  // الغلاف: undefined = بلا تغيير، null = إزالة
  const [cover, setCover] = useState<{ uri: string; mediaId?: string; busy: boolean; p?: number } | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { setErr(t("mobile.photosDenied")); return; }
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.9 });
    if (r.canceled) return;
    const file = fileFromAsset(r.assets[0]);
    const bad = checkFile(file, "avatar", await getLimits());
    if (bad) { setErr(errorText(bad, t)); return; }
    setErr(null);
    setAvatar({ uri: file.uri, busy: true, p: 0 });
    try {
      const up = await uploadUri(file, { purpose: "avatar" }, { onProgress: (p) => setAvatar((x) => (x ? { ...x, p } : x)) });
      await waitReady(up.media.id);
      setAvatar({ uri: file.uri, mediaId: up.media.id, busy: false });
    } catch (e) { setAvatar(null); setErr(errorText(e, t)); }
  };
  const pickCover = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { setErr(t("mobile.photosDenied")); return; }
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [3, 1], quality: 0.9 });
    if (r.canceled) return;
    const file = fileFromAsset(r.assets[0]);
    const bad = checkFile(file, "avatar", await getLimits());
    if (bad) { setErr(errorText(bad, t)); return; }
    setErr(null);
    setCover({ uri: file.uri, busy: true, p: 0 });
    try {
      const up = await uploadUri(file, { purpose: "avatar" }, { onProgress: (p) => setCover((x) => (x ? { ...x, p } : x)) });
      await waitReady(up.media.id);
      setCover({ uri: file.uri, mediaId: up.media.id, busy: false });
    } catch (e) { setCover(undefined); setErr(errorText(e, t)); }
  };
  const coverUri = cover === null ? null : cover?.uri ?? abs(user?.coverUrl ?? null) ?? null;
  const save = async () => {
    setErr(null);
    if (!f.displayName.trim()) { setErr(t("common.required")); return; }
    if (f.website && !/^https?:\/\/\S+\.\S+/.test(f.website)) { setErr(t("errors.validation_error")); return; }
    setBusy(true);
    try {
      await api("/me/profile", { method: "PATCH", body: { displayName: f.displayName.trim(), bio: f.bio, website: f.website || null, location: f.location.trim() || null, showProfileViews: f.showProfileViews, ...(avatar?.mediaId ? { avatarMediaId: avatar.mediaId } : {}), ...(cover === null ? { coverMediaId: null } : cover?.mediaId ? { coverMediaId: cover.mediaId } : {}) } });
      await reload(); toast(t("common.saved")); router.back();
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Screen>
      <Header title={t("profile.editProfile")} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: S(3), gap: S(2) }} keyboardShouldPersistTaps="handled">
        {err && <Notice text={err} />}
        <View style={{ gap: S(1) }}>
          <Txt variant="label">{t("profile.cover")}</Txt>
          <Pressable onPress={pickCover} accessibilityRole="button" accessibilityLabel={t("profile.changeCover")} style={{ aspectRatio: 3, borderRadius: R.lg, overflow: "hidden", borderWidth: 1, borderColor: C.border }}>
            {coverUri ? <Image source={{ uri: coverUri }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : <LinearGradient colors={G.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1 }} />}
            {cover?.busy && <View style={{ position: "absolute", top: 0, bottom: 0, start: 0, end: 0, backgroundColor: C.overlay, alignItems: "center", justifyContent: "center" }}><Txt style={{ color: "#fff" }}>{cover.p !== undefined && cover.p < 1 ? t("upload.uploading", { p: Math.round(cover.p * 100) }) : t("upload.processing")}</Txt></View>}
          </Pressable>
          <View style={{ flexDirection: "row", gap: S(2) }}>
            <Txt variant="small" style={{ color: C.blue }} onPress={pickCover} accessibilityRole="button">{t("profile.changeCover")}</Txt>
            {coverUri && <Txt variant="small" style={{ color: C.danger }} onPress={() => setCover(null)} accessibilityRole="button">{t("profile.removeCover")}</Txt>}
          </View>
        </View>
        <View style={{ alignItems: "center", gap: S(1) }}>
          <Pressable onPress={pick} accessibilityRole="button" accessibilityLabel={t("profile.avatar")}><Avatar uri={avatar?.uri ?? user?.avatarUrl} name={user?.displayName} size={96} /></Pressable>
          <Txt variant="small" style={{ color: C.blue }} onPress={pick}>{avatar?.busy ? (avatar.p !== undefined && avatar.p < 1 ? t("upload.uploading", { p: Math.round(avatar.p * 100) }) : t("upload.processing")) : t("profile.avatar")}</Txt>
        </View>
        <Field label={t("auth.displayName")} value={f.displayName} onChangeText={(v) => setF({ ...f, displayName: v })} maxLength={64} />
        <Field label={t("profile.bio")} value={f.bio} onChangeText={(v) => setF({ ...f, bio: v })} multiline maxLength={500} style={{ minHeight: 96, textAlignVertical: "top", paddingTop: S(1.5) }} />
        <Field label={t("profile.website")} value={f.website} onChangeText={(v) => setF({ ...f, website: v })} autoCapitalize="none" keyboardType="url" placeholder="https://" />
        <Field label={t("profile.location")} value={f.location} onChangeText={(v) => setF({ ...f, location: v })} maxLength={80} testID="edit-location" />
        <SwitchRow label={t("profile.showViews")} value={f.showProfileViews} onChange={(v) => setF({ ...f, showProfileViews: v })} />
        {/* الزينة المتحركة تُحفظ فوراً عند تطبيقها، وتظهر فقط لمن منحته الإدارة الصلاحية */}
        {user?.username && <ProfileDecorEditor username={user.username} />}
        <Button title={avatar?.busy || cover?.busy ? t("upload.uploadingFiles") : t("common.save")} onPress={save} loading={busy} disabled={busy || !!avatar?.busy || !!cover?.busy} />
      </ScrollView>
    </Screen>
  );
}
