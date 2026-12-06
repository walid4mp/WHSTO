import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { router } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { api, uploadUri, waitReady } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { Avatar, Button, Field, Header, Notice, Screen, Txt, useToast } from "../components/ui";
import { C, S } from "../lib/theme";

export default function EditProfile() {
  const { t } = useI18n();
  const { user, reload } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ displayName: user?.displayName ?? "", bio: user?.bio ?? "", website: user?.website ?? "" });
  const [avatar, setAvatar] = useState<{ uri: string; mediaId?: string; busy: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { setErr(t("mobile.photosDenied")); return; }
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.9 });
    if (r.canceled) return;
    const a = r.assets[0];
    setAvatar({ uri: a.uri, busy: true });
    try {
      const up = await uploadUri({ uri: a.uri, name: a.fileName ?? "avatar.jpg", type: a.mimeType ?? "image/jpeg" }, { purpose: "avatar" });
      await waitReady(up.media.id);
      setAvatar({ uri: a.uri, mediaId: up.media.id, busy: false });
    } catch (e) { setAvatar(null); setErr(errorText(e, t)); }
  };
  const save = async () => {
    setErr(null);
    if (!f.displayName.trim()) { setErr(t("common.required")); return; }
    if (f.website && !/^https?:\/\/\S+\.\S+/.test(f.website)) { setErr(t("errors.validation_error")); return; }
    setBusy(true);
    try {
      await api("/me/profile", { method: "PATCH", body: { displayName: f.displayName.trim(), bio: f.bio, website: f.website || null, ...(avatar?.mediaId ? { avatarMediaId: avatar.mediaId } : {}) } });
      await reload(); toast(t("common.saved")); router.back();
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Screen>
      <Header title={t("profile.editProfile")} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: S(3), gap: S(2) }} keyboardShouldPersistTaps="handled">
        {err && <Notice text={err} />}
        <View style={{ alignItems: "center", gap: S(1) }}>
          <Pressable onPress={pick} accessibilityRole="button" accessibilityLabel={t("profile.avatar")}><Avatar uri={avatar?.uri ?? user?.avatarUrl} name={user?.displayName} size={96} /></Pressable>
          <Txt variant="small" style={{ color: C.blue }} onPress={pick}>{avatar?.busy ? t("feed.processing") : t("profile.avatar")}</Txt>
        </View>
        <Field label={t("auth.displayName")} value={f.displayName} onChangeText={(v) => setF({ ...f, displayName: v })} maxLength={64} />
        <Field label={t("profile.bio")} value={f.bio} onChangeText={(v) => setF({ ...f, bio: v })} multiline maxLength={500} style={{ minHeight: 96, textAlignVertical: "top", paddingTop: S(1.5) }} />
        <Field label={t("profile.website")} value={f.website} onChangeText={(v) => setF({ ...f, website: v })} autoCapitalize="none" keyboardType="url" placeholder="https://" />
        <Button title={t("common.save")} onPress={save} loading={busy} disabled={!!avatar?.busy} />
      </ScrollView>
    </Screen>
  );
}
