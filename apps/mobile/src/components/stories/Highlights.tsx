import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import { api, uploadUri, waitReady } from "../../lib/api";
import { checkFile, fileFromAsset, getLimits } from "../../lib/media";
import { errorText } from "../../lib/errors";
import { confirmAction } from "../../lib/confirm";
import { useI18n } from "../../lib/i18n";
import { useAuth } from "../../lib/auth";
import { useAsync } from "../../lib/useAsync";
import { C, FONT, R, S } from "../../lib/theme";
import { Button, Field, Loading, Row, Sheet, Txt, useToast } from "../ui";
import { Icon } from "../Icon";
import { mediaThumb, parseBackground, type MediaLite, type StoryAuthor, type StoryData } from "./model";
import { viewerStore } from "./viewerStore";

export type Highlight = {
  id: string; userId: string; title: string; position: number; coverMediaId: string | null; coverStoryId: string | null;
  cover: MediaLite | null; coverStory: { id: string; type: string; background: string | null; text: string | null } | null; stories: StoryData[];
};

/** صورة مصغرة للقصة: الصورة أو إطار الفيديو، وإلا الخلفية والنص */
export function StoryThumb({ story, size = 64, round }: { story: Pick<StoryData, "type" | "media" | "background" | "text">; size?: number; round?: boolean }) {
  const img = mediaThumb(story.media);
  const bg = parseBackground(story.background);
  const h = round ? size : (size * 16) / 9;
  return (
    <View style={{ width: size, height: h, borderRadius: round ? size / 2 : 10, overflow: "hidden", backgroundColor: "solid" in bg ? bg.solid : "#000", alignItems: "center", justifyContent: "center" }}>
      {"colors" in bg && !img && <LinearGradient colors={bg.colors} locations={bg.locations} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} />}
      {img ? <Image source={{ uri: img }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
        : <Txt numberOfLines={3} style={{ color: "#fff", fontFamily: FONT.bold, fontSize: Math.max(8, size / 7), lineHeight: Math.max(10, size / 5.5), textAlign: "center", padding: 4 }}>{story.text?.slice(0, 40)}</Txt>}
      {story.type === "video" && !round && <View style={{ position: "absolute", top: 4, end: 4, backgroundColor: "#0008", borderRadius: 8, padding: 2 }}><Icon name="play" size={10} color="#fff" fill /></View>}
    </View>
  );
}

function HighlightCover({ h, size }: { h: Highlight; size: number }) {
  if (h.cover) return <Image source={{ uri: mediaThumb(h.cover) }} style={{ width: size, height: size, borderRadius: size / 2 }} contentFit="cover" />;
  if (h.coverStory) return <StoryThumb story={{ type: h.coverStory.type as StoryData["type"], background: h.coverStory.background, text: h.coverStory.text, media: null }} size={size} round />;
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: C.surface2 }} />;
}

/** صف «الأبرز» في الملف الشخصي: فتح المجموعة في العارض، وللمالك: إنشاء وتعديل وترتيب */
export function HighlightsRow({ author, isSelf }: { author: StoryAuthor; isSelf: boolean }) {
  const { t, rtl } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Highlight[] }>(`/users/${author.id}/highlights`), [author.id]);
  const [edit, setEdit] = useState<Highlight | "new" | null>(null);
  const [manage, setManage] = useState(false);
  const items = s.data?.items ?? [];
  if (!isSelf && !items.length) return null;
  const viewable = items.filter((h) => h.stories.length);
  const open = (h: Highlight) => viewerStore.open({ groups: viewable.map((x) => ({ author, stories: x.stories, isSelf, title: x.title })), start: viewable.indexOf(h), startStory: 0, onChanged: s.reload });
  const move = async (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    s.setData({ items: next });
    try { await api("/me/highlights/order", { method: "PUT", body: { ids: next.map((x) => x.id) } }); toast(t("stories.orderSaved")); } catch (e) { toast(errorText(e, t)); void s.reload(); }
  };
  return (
    <View testID="highlights" accessibilityLabel={t("stories.highlights")}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ direction: rtl ? "rtl" : "ltr" }} contentContainerStyle={{ gap: S(1.5), paddingHorizontal: S(2), paddingVertical: S(1), alignItems: "flex-start" }}>
        {isSelf && (
          <Pressable onPress={() => setEdit("new")} accessibilityRole="button" testID="highlight-new" style={{ alignItems: "center", width: 72, gap: 4 }}>
            <View style={{ width: 62, height: 62, borderRadius: 31, borderWidth: 2, borderStyle: "dashed", borderColor: C.border, alignItems: "center", justifyContent: "center" }}><Icon name="plus" /></View>
            <Txt variant="faint" numberOfLines={1}>{t("stories.newHighlight")}</Txt>
          </Pressable>
        )}
        {items.map((h, i) => (
          <View key={h.id} style={{ alignItems: "center", width: 72, gap: 4 }}>
            <Pressable onPress={() => (manage ? setEdit(h) : h.stories.length ? open(h) : setEdit(h))} accessibilityRole="button" accessibilityLabel={h.title} testID="highlight-item" style={{ alignItems: "center", gap: 4 }}>
              <View style={{ padding: 2, borderRadius: 33, borderWidth: 2, borderColor: C.border }}><HighlightCover h={h} size={58} /></View>
              <Txt variant="faint" numberOfLines={1} style={{ color: C.text, maxWidth: 72 }}>{h.title}</Txt>
            </Pressable>
            {manage && (
              <Row gap={0.5}>
                <Pressable disabled={i === 0} onPress={() => move(i, -1)} accessibilityRole="button" accessibilityLabel={t("stories.moveUp")} hitSlop={6} style={{ opacity: i === 0 ? 0.3 : 1, transform: [{ rotate: rtl ? "0deg" : "180deg" }] }}><Icon name="chevron" size={16} /></Pressable>
                <Pressable disabled={i === items.length - 1} onPress={() => move(i, 1)} accessibilityRole="button" accessibilityLabel={t("stories.moveDown")} hitSlop={6} style={{ opacity: i === items.length - 1 ? 0.3 : 1, transform: [{ rotate: rtl ? "180deg" : "0deg" }] }}><Icon name="chevron" size={16} /></Pressable>
              </Row>
            )}
          </View>
        ))}
        {isSelf && items.length > 0 && (
          <Pressable onPress={() => setManage((m) => !m)} accessibilityRole="button" accessibilityState={{ selected: manage }} testID="highlight-manage"
            style={{ alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: S(1.5), height: 34, borderRadius: R.pill, backgroundColor: manage ? C.purple : C.surface2, borderWidth: 1, borderColor: C.border }}>
            <Icon name={manage ? "check" : "edit"} size={14} color={manage ? "#fff" : C.text} /><Txt variant="small" style={{ color: manage ? "#fff" : C.text }}>{manage ? t("common.done") : t("stories.edit")}</Txt>
          </Pressable>
        )}
      </ScrollView>
      {edit && <HighlightEditor initial={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void s.reload(); }} />}
    </View>
  );
}

/** إنشاء مجموعة أو تعديلها: العنوان، القصص وترتيبها، الغلاف (من القصص أو صورة مرفوعة)، والحذف */
export function HighlightEditor({ initial, onClose, onSaved }: { initial: Highlight | null; onClose: () => void; onSaved: () => void }) {
  const { t, rtl } = useI18n();
  const toast = useToast();
  const archive = useAsync(() => api<{ items: StoryData[] }>("/me/stories/archive"), []);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [ids, setIds] = useState<string[]>(initial?.stories.map((x) => x.id) ?? []);
  const [coverStoryId, setCoverStoryId] = useState<string | null>(initial?.coverStoryId ?? null);
  const [cover, setCover] = useState<MediaLite | null>(initial?.coverMediaId ? initial.cover : null);
  const [uploading, setUploading] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const all = archive.data?.items ?? [];
  const byId = new Map([...(initial?.stories ?? []), ...all].map((x) => [x.id, x]));
  const toggle = (id: string) => setIds((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  const move = (i: number, d: -1 | 1) => setIds((l) => { const n = [...l]; const j = i + d; if (j < 0 || j >= n.length) return l; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const upload = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { toast(t("mobile.photosDenied")); return; }
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.9, allowsEditing: true, aspect: [1, 1] });
    if (res.canceled || !res.assets?.length) return;
    const f = fileFromAsset(res.assets[0]);
    const bad = checkFile(f, "story", await getLimits());
    if (bad) { toast(errorText(bad, t)); return; }
    setUploading(0);
    try {
      const up = await uploadUri(f, { purpose: "story" }, { onProgress: setUploading });
      const m = up.media.status === "ready" ? up.media : await waitReady(up.media.id);
      setCover(m); setCoverStoryId(null);
    } catch (e) { toast(errorText(e, t)); } finally { setUploading(null); }
  };
  const save = async () => {
    if (!title.trim() || !ids.length) return;
    setBusy(true);
    const body = { title: title.trim(), storyIds: ids, coverMediaId: cover?.id ?? null, coverStoryId: cover ? null : coverStoryId && ids.includes(coverStoryId) ? coverStoryId : ids[0] };
    try {
      if (initial) await api(`/highlights/${initial.id}`, { method: "PATCH", body });
      else await api("/highlights", { body: { ...body, coverMediaId: body.coverMediaId ?? undefined, coverStoryId: body.coverStoryId ?? undefined } });
      toast(t("stories.highlightSaved")); onSaved();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const del = async () => {
    if (!initial || !(await confirmAction(t("stories.deleteHighlight"), t("stories.deleteHighlightConfirm"), t("common.delete"), t("common.cancel")))) return;
    try { await api(`/highlights/${initial.id}`, { method: "DELETE" }); onSaved(); } catch (e) { toast(errorText(e, t)); }
  };
  const effectiveCover = cover ? null : (coverStoryId && ids.includes(coverStoryId) ? coverStoryId : ids[0]);
  return (
    <Sheet title={initial ? t("stories.editHighlight") : t("stories.newHighlight")} onClose={onClose}>
      <Field label={t("stories.highlightTitle")} value={title} maxLength={40} onChangeText={setTitle} testID="highlight-title" />
      <View style={{ gap: S(1) }}>
        <Txt variant="label">{t("stories.cover")}</Txt>
        <Row gap={1.5}>
          {cover ? <Image source={{ uri: mediaThumb(cover) }} style={{ width: 56, height: 56, borderRadius: 28 }} />
            : effectiveCover && byId.get(effectiveCover) ? <StoryThumb story={byId.get(effectiveCover)!} size={56} round /> : <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: C.surface2 }} />}
          <Button small kind="secondary" icon="image" title={uploading !== null ? `${Math.round(uploading * 100)}%` : t("stories.coverUpload")} loading={uploading !== null} onPress={upload} testID="highlight-cover-upload" />
          {cover && <Button small kind="ghost" icon="x" title={t("common.cancel")} onPress={() => setCover(null)} />}
        </Row>
        <Txt variant="faint">{t("stories.coverFromStory")}</Txt>
      </View>
      {ids.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ direction: rtl ? "rtl" : "ltr" }} contentContainerStyle={{ gap: S(1) }} accessibilityLabel={t("stories.reorder")}>
          {ids.map((id, i) => byId.get(id) && (
            <View key={id} style={{ alignItems: "center", gap: 4 }}>
              <Pressable onPress={() => { setCover(null); setCoverStoryId(id); }} accessibilityRole="button" accessibilityLabel={t("stories.cover")} style={{ borderRadius: 12, borderWidth: 2, borderColor: !cover && effectiveCover === id ? C.gold : "transparent" }}>
                <StoryThumb story={byId.get(id)!} size={52} />
                {!cover && effectiveCover === id && <View style={{ position: "absolute", top: -6, end: -6, backgroundColor: C.gold, borderRadius: 10, padding: 2 }}><Icon name="star" size={12} color="#2A1A00" fill /></View>}
              </Pressable>
              <Row gap={0.5}>
                <Pressable disabled={i === 0} onPress={() => move(i, -1)} accessibilityLabel={t("stories.moveUp")} hitSlop={6} style={{ opacity: i === 0 ? 0.3 : 1, transform: [{ rotate: rtl ? "0deg" : "180deg" }] }}><Icon name="chevron" size={14} /></Pressable>
                <Pressable disabled={i === ids.length - 1} onPress={() => move(i, 1)} accessibilityLabel={t("stories.moveDown")} hitSlop={6} style={{ opacity: i === ids.length - 1 ? 0.3 : 1, transform: [{ rotate: rtl ? "180deg" : "0deg" }] }}><Icon name="chevron" size={14} /></Pressable>
              </Row>
            </View>
          ))}
        </ScrollView>
      )}
      <Txt variant="label">{t("stories.chooseStories", { n: ids.length })}</Txt>
      {archive.loading && !archive.data ? <Loading /> : !all.length ? <Txt variant="muted">{t("stories.archiveEmpty")}</Txt> : (
        <Row gap={1} style={{ flexWrap: "wrap" }}>
          {all.map((x) => {
            const n = ids.indexOf(x.id);
            return (
              <Pressable key={x.id} onPress={() => toggle(x.id)} accessibilityRole="checkbox" accessibilityState={{ checked: n >= 0 }} aria-checked={n >= 0} testID="highlight-pick" style={{ borderRadius: 12, borderWidth: 2, borderColor: n >= 0 ? C.purple : "transparent" }}>
                <StoryThumb story={x} size={70} />
                {n >= 0 && <View style={{ position: "absolute", top: 4, start: 4, minWidth: 22, height: 22, borderRadius: 11, backgroundColor: C.purple, alignItems: "center", justifyContent: "center" }}><Txt style={{ color: "#fff", fontSize: 12, lineHeight: 16, fontFamily: FONT.bold }}>{n + 1}</Txt></View>}
              </Pressable>
            );
          })}
        </Row>
      )}
      <Row gap={1}>
        {initial && <Button kind="danger" icon="trash" title={t("stories.deleteHighlight")} onPress={del} testID="highlight-delete" />}
        <Button style={{ flex: 1 }} full icon="check" title={t("common.save")} loading={busy} disabled={!title.trim() || !ids.length || uploading !== null} onPress={save} testID="highlight-save" />
      </Row>
    </Sheet>
  );
}

/** إضافة قصة إلى مجموعة موجودة أو جديدة */
export function AddToHighlight({ storyId, onClose }: { storyId: string; onClose: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Highlight[] }>(`/users/${user!.id}/highlights`), [user?.id]);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const addTo = async (h: Highlight) => {
    if (h.stories.some((x) => x.id === storyId)) { toast(t("stories.addedToHighlight", { name: h.title })); onClose(); return; }
    setBusy(true);
    try { await api(`/highlights/${h.id}`, { method: "PATCH", body: { storyIds: [...h.stories.map((x) => x.id), storyId] } }); toast(t("stories.addedToHighlight", { name: h.title })); onClose(); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const create = async () => {
    if (!title.trim()) return;
    setBusy(true);
    try { await api("/highlights", { body: { title: title.trim(), storyIds: [storyId] } }); toast(t("stories.addedToHighlight", { name: title.trim() })); onClose(); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("stories.addToHighlight")} onClose={onClose}>
      <Field placeholder={t("stories.highlightTitle")} value={title} maxLength={40} onChangeText={setTitle} onSubmitEditing={create} testID="add-hl-title" />
      <Button icon="plus" title={t("stories.newHighlight")} disabled={!title.trim() || busy} onPress={create} testID="add-hl-create" />
      {s.loading && !s.data ? <Loading /> : (s.data?.items ?? []).map((h) => (
        <Pressable key={h.id} onPress={() => addTo(h)} disabled={busy} accessibilityRole="button" testID="add-hl-item" style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: S(1.5), paddingVertical: S(0.75), backgroundColor: pressed ? C.surface2 : "transparent", borderRadius: 12 })}>
          <HighlightCover h={h} size={44} />
          <Txt variant="bold" style={{ flex: 1 }} numberOfLines={1}>{h.title}</Txt>
          <Txt variant="faint">{h.stories.length}</Txt>
        </Pressable>
      ))}
    </Sheet>
  );
}
