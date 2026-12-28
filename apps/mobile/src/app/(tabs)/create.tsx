import { useRef, useState } from "react";
import { PostLinkFields, linkBody, type PostLinkValue } from "../../components/PostLink";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { api } from "../../lib/api";
import { useUploads } from "../../lib/useUploads";
import { uuid } from "../../lib/uuid";
import { UploadTile } from "../../components/UploadTile";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { Button, Field, IconButton, Notice, Row, Screen, SwitchRow, Tabs, Txt, useToast, Header } from "../../components/ui";
import { C, R, S } from "../../lib/theme";
import { Icon } from "../../components/Icon";
import { useHoldPlayback } from "../../lib/playback";

type Kind = "post" | "reel" | "poll";
const VIS = ["public", "followers", "friends", "private"] as const;

export default function Create() {
  useHoldPlayback("camera");
  const { t, rtl } = useI18n();
  const toast = useToast();
  const [kind, setKind] = useState<Kind>("post");
  const [body, setBody] = useState("");
  const posts = useUploads("post", { max: 10 });
  const reels = useUploads("reel", { max: 1 });
  const up = kind === "reel" ? reels : posts;
  const [visibility, setVisibility] = useState<(typeof VIS)[number]>("public");
  // إعدادات المنشور: تُرسل مع النشر ويمكن تغييرها لاحقاً من «تعديل المنشور»
  const [allowComments, setAllowComments] = useState(true);
  const [allowDownload, setAllowDownload] = useState(true);
  const [link, setLink] = useState<PostLinkValue>({ url: "", label: "" });
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // قفل فوري ضد النقر المزدوج (حالة React لا تتحدث قبل النقرة الثانية) ومفتاح مسودة يمنع التكرار في الخادم
  const submitting = useRef(false);
  const draftKey = useRef(uuid());

  const pick = async (source: "gallery" | "camera") => {
    setErr(null);
    const video = kind === "reel";
    let res: ImagePicker.ImagePickerResult;
    if (source === "camera") {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) { setErr(t("upload.cameraDenied")); return; }
      res = await ImagePicker.launchCameraAsync({ mediaTypes: video ? ["videos"] : ["images"], quality: 0.9, videoExportPreset: ImagePicker.VideoExportPreset.H264_1920x1080, videoMaxDuration: video ? 180 : undefined });
    } else {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) { setErr(t("mobile.photosDenied")); return; }
      res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: video ? ["videos"] : ["images", "videos"], allowsMultipleSelection: !video, selectionLimit: video ? 1 : Math.max(1, 10 - posts.items.length), quality: 0.9, videoExportPreset: ImagePicker.VideoExportPreset.H264_1920x1080 });
    }
    if (res.canceled || !res.assets?.length) return;
    // ملف مرفوض (حجم أو مدة أو نوع) يظهر سببه فوراً قبل أي رفع
    const bad = await up.add(res.assets, video);
    if (bad) setErr(errorText(bad, t));
  };

  const failMsg = up.failed[0] ? errorText(up.failed[0].error, t) : null;
  const submit = async () => {
    if (submitting.current) return;
    setErr(null);
    let type: string;
    const ready = up.ready;
    if (kind === "poll") {
      if (!question.trim() || options.filter((o) => o.trim()).length < 2) { setErr(t("common.required")); return; }
      type = "poll";
    } else {
      // لا ننشر أبداً دون الملفات التي اختارها المستخدم: ننتظر اكتمالها أو نطلب إعادة المحاولة
      if (up.pending) { setErr(t("upload.waitUploads")); return; }
      if (up.failed.length) { setErr(t("upload.someFailed")); return; }
      if (kind === "reel") {
        if (ready.length !== 1 || ready[0].media!.kind !== "video") { setErr(t("mobile.reelNeedsVideo")); return; }
        type = "reel";
      } else if (!ready.length) {
        if (!body.trim()) { setErr(t("common.required")); return; }
        type = "text";
      } else type = ready.every((m) => m.media!.kind === "image") ? "photo" : ready.length === 1 ? "video" : "";
      if (!type) { setErr(t("mobile.mixedMedia")); return; }
    }
    submitting.current = true;
    setBusy(true);
    try {
      const r = await api<{ post: { id: string } }>("/posts", { body: { type, body, visibility, allowComments, allowDownload, ...(type === "reel" || type === "video" ? linkBody(link) : {}), clientKey: draftKey.current, mediaIds: kind === "poll" ? [] : ready.map((m) => m.media!.id), ...(kind === "poll" ? { poll: { question: question.trim(), options: options.map((o) => o.trim()).filter(Boolean) } } : {}) } });
      // النجاح يُعلن فقط بعد رد الخادم؛ عند الفشل يبقى النص والملفات كما هي لإعادة المحاولة
      setBody(""); up.reset(); setQuestion(""); setOptions(["", ""]);
      draftKey.current = uuid();
      toast(t("upload.published"));
      router.push(`/post/${r.post.id}`);
    } catch (e) { setErr(errorText(e, t)); } finally { submitting.current = false; setBusy(false); }
  };

  return (
    <Screen>
      <Header title={t("nav.create")} />
      <Tabs value={kind} onChange={(k) => { if (k !== kind) { posts.clear(); reels.clear(); } setKind(k); setErr(null); }} items={[{ key: "post", label: t("feed.post") }, { key: "reel", label: t("nav.reels") }, { key: "poll", label: t("feed.addPoll") }]} />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: S(2), gap: S(2) }} keyboardShouldPersistTaps="handled">
          {err && <Notice text={err} />}
          <TextInput value={body} onChangeText={setBody} placeholder={t("feed.whatsNew")} placeholderTextColor={C.faint} multiline maxLength={5000} accessibilityLabel={t("feed.whatsNew")}
            style={{ minHeight: 120, color: C.text, fontSize: 16, backgroundColor: C.surface, borderRadius: R.md, padding: S(2), textAlignVertical: "top", textAlign: rtl ? "right" : "left", borderWidth: 1, borderColor: C.border }} />
          {kind === "poll" ? (
            <View style={{ gap: S(1.5) }}>
              <Field label={t("feed.pollQuestion")} value={question} onChangeText={setQuestion} maxLength={300} />
              {options.map((o, i) => (
                <Row key={i}>
                  <View style={{ flex: 1 }}><Field placeholder={`${t("feed.option")} ${i + 1}`} value={o} onChangeText={(v) => setOptions((x) => x.map((y, j) => (j === i ? v : y)))} maxLength={100} accessibilityLabel={`${t("feed.option")} ${i + 1}`} /></View>
                  {options.length > 2 && <IconButton name="x" label={t("common.delete")} onPress={() => setOptions((x) => x.filter((_, j) => j !== i))} />}
                </Row>
              ))}
              {options.length < 6 && <Button small kind="ghost" icon="plus" title={t("feed.addOption")} onPress={() => setOptions((x) => [...x, ""])} style={{ alignSelf: "flex-start" }} />}
            </View>
          ) : (
            <View style={{ gap: S(1.5) }}>
              {up.items.length > 0 && (
                <Row style={{ flexWrap: "wrap" }}>
                  {up.items.map((m) => <UploadTile key={m.key} item={m} onRetry={() => up.retry(m.key)} onRemove={() => up.remove(m.key)} />)}
                </Row>
              )}
              {failMsg && (
                <View style={{ gap: S(1) }}>
                  <Notice text={failMsg} />
                  <Button small kind="ghost" icon="refresh" title={t("upload.retryAll")} onPress={up.retryFailed} style={{ alignSelf: "flex-start" }} />
                </View>
              )}
              <Row style={{ flexWrap: "wrap" }}>
                <Button kind="ghost" icon={kind === "reel" ? "video" : "image"} title={kind === "reel" ? t("mobile.pickVideo") : t("feed.addMedia")} onPress={() => pick("gallery")} />
                {Platform.OS !== "web" && <Button kind="ghost" icon="camera" title={t("upload.camera")} onPress={() => pick("camera")} />}
              </Row>
              {kind === "reel" && <Txt variant="faint">{t("upload.videoHint")}</Txt>}
              {kind === "reel" && (
                <Pressable onPress={() => router.push("/reel-new")} accessibilityRole="button" testID="open-reel-editor"
                  style={{ flexDirection: "row", alignItems: "center", gap: S(1.5), padding: S(1.5), borderRadius: R.md, borderWidth: 1, borderColor: C.gold, backgroundColor: C.purple + "22" }}>
                  <Icon name="spark" size={22} color={C.gold} />
                  <View style={{ flex: 1 }}><Txt variant="bold">{t("re.open")}</Txt><Txt variant="faint">{t("re.openHint")}</Txt></View>
                </Pressable>
              )}
            </View>
          )}
          <View style={{ gap: S(1) }}>
            <Txt variant="muted">{t("feed.visibility")}</Txt>
            <Row style={{ flexWrap: "wrap" }}>
              {VIS.map((v) => (
                <Pressable key={v} onPress={() => setVisibility(v)} accessibilityRole="radio" accessibilityState={{ checked: visibility === v }}
                  style={{ paddingHorizontal: S(2), height: 36, borderRadius: R.pill, justifyContent: "center", borderWidth: 1, borderColor: visibility === v ? C.purple : C.border, backgroundColor: visibility === v ? C.purple + "33" : "transparent" }}>
                  <Txt variant="small">{t(`feed.${v}`)}</Txt>
                </Pressable>
              ))}
            </Row>
          </View>
          <View style={{ gap: S(0.5) }}>
            <Txt variant="muted">{t("postMenu.postSettings")}</Txt>
            <SwitchRow label={t("postMenu.allowComments")} value={allowComments} onChange={setAllowComments} />
            {kind !== "poll" && (kind === "reel" || up.items.length > 0) && <SwitchRow label={t("postMenu.allowDownload")} hint={t("postMenu.allowDownloadHint")} value={allowDownload} onChange={setAllowDownload} />}
            {(kind === "reel" || (up.items.length === 1 && up.items[0].file.kind === "video")) && <PostLinkFields value={link} onChange={setLink} />}
          </View>
          <Button title={busy ? t("feed.publishing") : up.pending && kind !== "poll" ? t("upload.uploadingFiles") : t("feed.post")} onPress={submit} loading={busy} disabled={busy || (kind !== "poll" && up.pending)} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
