import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Switch, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { api, uploadUri, waitReady, type MediaRef } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { C, FONT, R, S } from "../lib/theme";
import { Button, Chip, Header, Notice, Row, Screen, Tabs, Txt, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import { fetchStories } from "../components/Stories";

const BACKGROUNDS = ["#7652D6", "#4285E8", "#E9A317", "#FF4D8D", "#12B886", "#16131F"];
const AUDIENCES = ["public", "followers", "friends", "close_friends"] as const;
type Mode = "text" | "media";

/** إنشاء قصة حقيقية عبر POST /stories (تنتهي بعد 24 ساعة) */
export default function NewStory() {
  const { t, rtl } = useI18n();
  const toast = useToast();
  const [mode, setMode] = useState<Mode>("text");
  const [text, setText] = useState("");
  const [bg, setBg] = useState(BACKGROUNDS[0]);
  const [media, setMedia] = useState<{ uri: string; kind: "image" | "video"; ref?: MediaRef; state: "uploading" | "ready" | "error" } | null>(null);
  const [audience, setAudience] = useState<(typeof AUDIENCES)[number]>("followers");
  const [allowReplies, setAllowReplies] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pick = async () => {
    setErr(null);
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { setErr(t("mobile.photosDenied")); return; }
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images", "videos"], quality: 0.9, videoMaxDuration: 60, allowsEditing: Platform.OS !== "web", aspect: [9, 16] });
    if (res.canceled) return;
    const a = res.assets[0];
    const kind = a.type === "video" ? "video" : "image";
    setMedia({ uri: a.uri, kind, state: "uploading" });
    try {
      const up = await uploadUri({ uri: a.uri, name: a.fileName ?? `story.${kind === "video" ? "mp4" : "jpg"}`, type: a.mimeType ?? (kind === "video" ? "video/mp4" : "image/jpeg") }, { purpose: "story" });
      const ready = await waitReady(up.media.id);
      setMedia({ uri: a.uri, kind, ref: ready, state: "ready" });
    } catch (e) { setMedia((m) => (m ? { ...m, state: "error" } : m)); setErr(errorText(e, t)); }
  };

  const canPublish = mode === "text" ? !!text.trim() : media?.state === "ready";
  const publish = async () => {
    if (!canPublish) return;
    setBusy(true); setErr(null);
    try {
      const body = mode === "text"
        ? { type: "text", text: text.trim(), background: bg, audience, allowReplies }
        : { type: media!.kind, mediaId: media!.ref!.id, text: text.trim() || undefined, audience, allowReplies };
      await api("/stories", { body });
      await fetchStories().catch(() => {});
      toast(t("stories.published"));
      router.back();
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };

  return (
    <Screen>
      <Header title={t("stories.add")} onBack={() => router.back()} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: S(2), gap: S(2) }} keyboardShouldPersistTaps="handled">
          <Tabs value={mode} onChange={setMode} items={[{ key: "text", label: t("stories.textStory"), icon: "text" }, { key: "media", label: t("stories.mediaStory"), icon: "image" }]} />

          {/* معاينة بنسبة 9:16 كما ستظهر للمشاهدين */}
          <View style={{ alignSelf: "center", width: "70%", maxWidth: 320, aspectRatio: 9 / 16, borderRadius: R.lg, overflow: "hidden", backgroundColor: mode === "text" ? bg : C.surface2, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: C.border }}>
            {mode === "text" ? (
              <TextInput value={text} onChangeText={setText} placeholder={t("stories.write")} placeholderTextColor="rgba(255,255,255,0.7)" multiline maxLength={500}
                style={{ color: "#fff", fontSize: 24, lineHeight: 34, fontFamily: FONT.bold, textAlign: "center", padding: S(2), width: "100%" }} accessibilityLabel={t("stories.write")} />
            ) : media ? (
              <>
                <Image source={{ uri: media.uri }} style={{ position: "absolute", top: 0, bottom: 0, start: 0, end: 0 }} contentFit="cover" />
                {media.state === "uploading" && <View style={{ backgroundColor: C.overlay, padding: S(1), borderRadius: R.sm }}><Txt style={{ color: "#fff" }}>{t("feed.processing")}</Txt></View>}
              </>
            ) : (
              <Pressable onPress={pick} accessibilityRole="button" style={{ alignItems: "center", gap: S(1) }}>
                <Icon name="image" size={40} color={C.violet} /><Txt variant="muted">{t("feed.addMedia")}</Txt>
              </Pressable>
            )}
          </View>

          {mode === "text" ? (
            <View style={{ gap: S(1) }}>
              <Txt variant="label">{t("stories.background")}</Txt>
              <Row gap={1.5} style={{ flexWrap: "wrap" }}>
                {BACKGROUNDS.map((c) => (
                  <Pressable key={c} onPress={() => setBg(c)} accessibilityRole="radio" accessibilityState={{ selected: bg === c }} accessibilityLabel={c}
                    style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c, borderWidth: bg === c ? 3 : 1, borderColor: bg === c ? C.gold : C.border }} />
                ))}
              </Row>
            </View>
          ) : (
            <>
              {media && <Button kind="secondary" icon="image" title={t("feed.addMedia")} onPress={pick} />}
              <TextInput value={text} onChangeText={setText} placeholder={t("stories.write")} placeholderTextColor={C.faint} maxLength={500}
                style={{ minHeight: 48, borderRadius: R.md, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, color: C.text, paddingHorizontal: S(1.5), fontFamily: FONT.regular, textAlign: rtl ? "right" : "left" }} />
            </>
          )}

          <View style={{ gap: S(1) }}>
            <Txt variant="label">{t("feed.visibility")}</Txt>
            <Row gap={1} style={{ flexWrap: "wrap" }}>
              {AUDIENCES.map((a) => <Chip key={a} label={a === "close_friends" ? t("stories.closeFriends") : t(`feed.${a}`)} active={audience === a} onPress={() => setAudience(a)} />)}
            </Row>
          </View>
          <Row style={{ justifyContent: "space-between" }}>
            <Txt>{t("stories.allowReplies")}</Txt>
            <Switch value={allowReplies} onValueChange={setAllowReplies} trackColor={{ true: C.purple, false: C.surface3 }} thumbColor="#fff" />
          </Row>
          {err && <Notice text={err} />}
          <Button full title={t("stories.publish")} icon="send" loading={busy} disabled={!canPublish || busy} onPress={publish} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
