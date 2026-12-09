import { useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Switch, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { abs, api } from "../lib/api";
import { useUploads } from "../lib/useUploads";
import { uuid } from "../lib/uuid";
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
  const up = useUploads("story", { max: 1 });
  const media = up.items[0];
  const [audience, setAudience] = useState<(typeof AUDIENCES)[number]>("followers");
  const [allowReplies, setAllowReplies] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const draftKey = useRef(uuid());

  const pick = async (source: "gallery" | "camera" = "gallery") => {
    setErr(null);
    let res: ImagePicker.ImagePickerResult;
    if (source === "camera") {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) { setErr(t("upload.cameraDenied")); return; }
      res = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.9 });
    } else {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) { setErr(t("mobile.photosDenied")); return; }
      res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images", "videos"], quality: 0.9, allowsEditing: Platform.OS !== "web", aspect: [9, 16] });
    }
    if (res.canceled || !res.assets?.length) return;
    // فيديو أطول من 60 ثانية أو ملف كبير أو نوع غير مدعوم: السبب يظهر قبل أي رفع
    const bad = await up.add(res.assets.slice(0, 1), true);
    if (bad) setErr(errorText(bad, t));
  };

  // القصة لا تُنشر إلا بعد أن يُحفظ ملفها ويُجهَّز في الخادم
  const canPublish = mode === "text" ? !!text.trim() : media?.state === "ready";
  const publish = async () => {
    if (!canPublish || submitting.current) return;
    submitting.current = true;
    setBusy(true); setErr(null);
    try {
      const body = mode === "text"
        ? { type: "text", text: text.trim(), background: bg, audience, allowReplies, clientKey: draftKey.current }
        : { type: media!.media!.kind, mediaId: media!.media!.id, text: text.trim() || undefined, audience, allowReplies, clientKey: draftKey.current };
      await api("/stories", { body });
      up.reset();
      draftKey.current = uuid();
      await fetchStories().catch(() => {});
      toast(t("stories.published"));
      router.back();
    } catch (e) { setErr(errorText(e, t)); } finally { submitting.current = false; setBusy(false); }
  };
  const busyUpload = media && (media.state === "preparing" || media.state === "uploading" || media.state === "processing");
  const stateLabel = !media ? "" : media.state === "uploading" ? t("upload.uploading", { p: Math.round(media.progress * 100) })
    : media.state === "preparing" ? t("upload.preparing") : media.state === "processing" ? t("upload.processing") : media.state === "error" ? t("upload.failed") : "";
  const preview = media?.file.kind === "image" ? media.file.uri : abs(media?.media?.urls?.poster);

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
                {preview ? <Image source={{ uri: preview }} style={{ position: "absolute", top: 0, bottom: 0, start: 0, end: 0 }} contentFit="cover" />
                  : <Icon name="video" size={44} color={C.muted} />}
                {media.file.kind === "video" && <View style={{ position: "absolute", top: S(1), start: S(1), backgroundColor: "#0008", borderRadius: 12, padding: 4 }}><Icon name="play" size={14} color="#fff" fill /></View>}
                {(busyUpload || media.state === "error") && (
                  <View style={{ position: "absolute", bottom: S(1.5), start: S(1.5), end: S(1.5), backgroundColor: C.overlay, padding: S(1), borderRadius: R.sm, gap: 6 }}>
                    <Txt style={{ color: media.state === "error" ? C.danger : "#fff", textAlign: "center" }}>{stateLabel}</Txt>
                    {busyUpload && <View style={{ height: 4, borderRadius: 2, backgroundColor: "#fff3", overflow: "hidden" }}><View style={{ height: 4, width: `${media.state === "processing" ? 100 : Math.max(4, Math.round(media.progress * 100))}%`, backgroundColor: media.state === "processing" ? C.gold : C.purple }} /></View>}
                    {media.state === "error" && <Button small kind="secondary" icon="refresh" title={t("upload.retry")} onPress={() => up.retry(media.key)} />}
                  </View>
                )}
              </>
            ) : (
              <Pressable onPress={() => pick("gallery")} accessibilityRole="button" style={{ alignItems: "center", gap: S(1) }}>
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
              {media?.state === "error" && <Notice text={errorText(media.error, t)} />}
              <Row style={{ flexWrap: "wrap" }}>
                <Button kind="secondary" icon="image" title={t("feed.addMedia")} onPress={() => pick("gallery")} />
                {Platform.OS !== "web" && <Button kind="secondary" icon="camera" title={t("upload.camera")} onPress={() => pick("camera")} />}
                {busyUpload && <Button kind="ghost" icon="x" title={t("upload.cancel")} onPress={() => up.remove(media!.key)} />}
              </Row>
              <Txt variant="faint">{t("upload.storyVideoHint")}</Txt>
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
          <Button full title={mode === "media" && busyUpload ? t("upload.uploadingFiles") : t("stories.publish")} icon="send" loading={busy} disabled={!canPublish || busy} onPress={publish} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
