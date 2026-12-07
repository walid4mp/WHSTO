import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { api, uploadUri, waitReady, type MediaRef } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { Button, Field, IconButton, Notice, Row, Screen, Tabs, Txt, useToast, Header } from "../../components/ui";
import { C, R, S } from "../../lib/theme";

type Kind = "post" | "reel" | "poll";
type Picked = { uri: string; kind: "image" | "video"; media?: MediaRef; state: "uploading" | "processing" | "ready" | "error" };
const VIS = ["public", "followers", "friends", "private"] as const;

export default function Create() {
  const { t, rtl } = useI18n();
  const toast = useToast();
  const [kind, setKind] = useState<Kind>("post");
  const [body, setBody] = useState("");
  const [media, setMedia] = useState<Picked[]>([]);
  const [visibility, setVisibility] = useState<(typeof VIS)[number]>("public");
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pick = async () => {
    setErr(null);
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { setErr(t("mobile.photosDenied")); return; }
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: kind === "reel" ? ["videos"] : ["images", "videos"], allowsMultipleSelection: kind === "post", selectionLimit: kind === "post" ? 10 - media.length : 1, quality: 0.9, videoMaxDuration: kind === "reel" ? 180 : undefined });
    if (res.canceled) return;
    for (const a of res.assets) {
      const isVideo = a.type === "video";
      const item: Picked = { uri: a.uri, kind: isVideo ? "video" : "image", state: "uploading" };
      setMedia((m) => (kind === "post" ? [...m, item] : [item]));
      try {
        const name = a.fileName ?? `upload.${isVideo ? "mp4" : "jpg"}`;
        const up = await uploadUri({ uri: a.uri, name, type: a.mimeType ?? (isVideo ? "video/mp4" : "image/jpeg") }, { purpose: "post" });
        setMedia((m) => m.map((x) => (x.uri === a.uri ? { ...x, state: "processing", media: up.media } : x)));
        const ready = await waitReady(up.media.id);
        setMedia((m) => m.map((x) => (x.uri === a.uri ? { ...x, state: "ready", media: ready } : x)));
      } catch (e) {
        setMedia((m) => m.map((x) => (x.uri === a.uri ? { ...x, state: "error" } : x)));
        setErr(errorText(e, t));
      }
    }
  };

  const ready = media.filter((m) => m.state === "ready" && m.media);
  const pending = media.some((m) => m.state === "uploading" || m.state === "processing");
  const submit = async () => {
    setErr(null);
    let type: string;
    if (kind === "poll") {
      if (!question.trim() || options.filter((o) => o.trim()).length < 2) { setErr(t("common.required")); return; }
      type = "poll";
    } else if (kind === "reel") {
      if (ready.length !== 1 || ready[0].kind !== "video") { setErr(t("mobile.reelNeedsVideo")); return; }
      type = "reel";
    } else if (!ready.length) {
      if (!body.trim()) { setErr(t("common.required")); return; }
      type = "text";
    } else type = ready.every((m) => m.kind === "image") ? "photo" : ready.length === 1 ? "video" : "";
    if (!type) { setErr(t("mobile.mixedMedia")); return; }
    setBusy(true);
    try {
      const r = await api<{ post: { id: string } }>("/posts", { body: { type, body, visibility, mediaIds: kind === "poll" ? [] : ready.map((m) => m.media!.id), ...(kind === "poll" ? { poll: { question: question.trim(), options: options.map((o) => o.trim()).filter(Boolean) } } : {}) } });
      setBody(""); setMedia([]); setQuestion(""); setOptions(["", ""]);
      toast(t("common.done"));
      router.push(`/post/${r.post.id}`);
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };

  return (
    <Screen>
      <Header title={t("nav.create")} />
      <Tabs value={kind} onChange={(k) => { setKind(k); setMedia([]); setErr(null); }} items={[{ key: "post", label: t("feed.post") }, { key: "reel", label: t("nav.reels") }, { key: "poll", label: t("feed.addPoll") }]} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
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
              <Row style={{ flexWrap: "wrap" }}>
                {media.map((m) => (
                  <View key={m.uri} style={{ width: 96, height: 96, borderRadius: R.md, overflow: "hidden", backgroundColor: C.surface2 }}>
                    <Image source={{ uri: m.uri }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
                    <View style={{ position: "absolute", bottom: 0, start: 0, end: 0, backgroundColor: "#000a", padding: 2 }}>
                      <Txt variant="faint" style={{ textAlign: "center", color: m.state === "error" ? C.danger : C.text }}>{m.state === "ready" ? "✓" : m.state === "error" ? "!" : t("feed.processing")}</Txt>
                    </View>
                    <Pressable onPress={() => setMedia((x) => x.filter((y) => y.uri !== m.uri))} accessibilityLabel={t("common.delete")} style={{ position: "absolute", top: 4, end: 4, backgroundColor: "#000a", borderRadius: 12, width: 24, height: 24, alignItems: "center", justifyContent: "center" }}><Txt variant="small">×</Txt></Pressable>
                  </View>
                ))}
              </Row>
              <Button kind="ghost" icon={kind === "reel" ? "video" : "image"} title={kind === "reel" ? t("mobile.pickVideo") : t("feed.addMedia")} onPress={pick} style={{ alignSelf: "flex-start" }} />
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
          <Button title={busy ? t("feed.publishing") : t("feed.post")} onPress={submit} loading={busy} disabled={pending} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
