import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import * as ImagePicker from "expo-image-picker";
import { api, uploadUri, waitReady } from "../lib/api";
import { checkFile, fileFromAsset, getLimits, type PickedFile } from "../lib/media";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { useAsync } from "../lib/useAsync";
import { Button, Card, Chip, Notice, Row, Txt, useToast } from "./ui";
import { Slider } from "./stories/Slider";
import { ProfileBackground, PresetSwatch, type ProfileBg } from "./ProfileDecor";
import { C, R, S } from "../lib/theme";

type P = Record<string, any>;
type Perks = { animatedAvatar: boolean; animatedAvatarUntil: string | null; backgroundKinds: string[]; backgroundUntil: string | null };
const PRESET_KINDS = ["gradient", "light", "seasonal", "tier"];
const tierOk = (preset: string, p: P) => preset === "vip_gold" ? !!p.isVip : preset === "verified_royal" ? !!p.verifiedType : preset === "creator_neon" ? p.verifiedType === "creator" : false;
function setProps<T extends object>(o: T, p: Partial<T>) { Object.assign(o, p); }
type Picked = PickedFile & { width: number; height: number };

/** يختار ملفاً من المعرض دون قص (القص في المعرض يُفقد الصورة المتحركة حركتها) */
async function pickMedia(kind: "images" | "videos" | "both"): Promise<Picked | null | "denied"> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return "denied";
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: kind === "both" ? ["images", "videos"] : [kind], allowsEditing: false, quality: 1 });
  if (r.canceled) return null;
  const a = r.assets[0];
  return { ...fileFromAsset(a), width: a.width, height: a.height };
}

/**
 * قسم «الزينة المتحركة» في تعديل الملف: يظهر فقط لمن منحته الإدارة الصلاحية.
 * الخادم يتحقق من الصلاحية والنوع المسموح عند الرفع والحفظ والعرض.
 */
export function ProfileDecorEditor({ username }: { username: string }) {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ perks: Perks; presets: Record<string, string[]> }>("/me/perks"), []);
  const prof = useAsync(() => api<{ profile: P }>(`/users/${username}`), [username]);
  const perks = s.data?.perks, p = prof.data?.profile;
  if (!perks || !p || (!perks.animatedAvatar && perks.backgroundKinds.length === 0)) return null;
  const until = (d: string | null) => d ? t("decor.until", { date: new Date(d).toLocaleDateString(locale) }) : t("decor.permanent");
  return (
    <Card style={{ gap: S(2) }}>
      <View testID="decor-editor"><Txt variant="title">✨ {t("decor.title")}</Txt></View>
      {perks.backgroundKinds.length > 0 && <BgEditor p={p} kinds={perks.backgroundKinds} presets={s.data!.presets} untilText={until(perks.backgroundUntil)} onChanged={prof.reload} />}
      {perks.animatedAvatar && <AvatarAnimEditor p={p} untilText={until(perks.animatedAvatarUntil)} onChanged={prof.reload} />}
    </Card>
  );
}

function Progress({ pct }: { pct: number | null }) {
  const { t } = useI18n();
  if (pct === null) return null;
  return <Txt variant="small" accessibilityRole="progressbar">{pct < 1 ? t("upload.uploading", { p: Math.round(pct * 100) }) : t("upload.processing")}</Txt>;
}

function BgEditor({ p, kinds, presets, untilText, onChanged }: { p: P; kinds: string[]; presets: Record<string, string[]>; untilText: string; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const cur = p.profileBg as ProfileBg | null;
  const [kind, setKind] = useState<string>(cur && kinds.includes(cur.kind) ? cur.kind : kinds[0]);
  const [preset, setPreset] = useState<string | undefined>(cur?.preset);
  const [file, setFile] = useState<Picked | null>(null);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const list = PRESET_KINDS.includes(kind) ? (presets[kind] ?? []).filter((x) => kind !== "tier" || tierOk(x, p)) : [];
  const isMedia = kind === "video" || kind === "animated_image";
  // المعاينة قبل الحفظ: الملف المختار أو الإعداد المختار أو الخلفية الحالية
  const preview: ProfileBg | null = isMedia
    ? file ? { kind: kind as ProfileBg["kind"], url: file.uri } : cur?.kind === kind ? cur : null
    : preset && list.includes(preset) ? { kind: kind as ProfileBg["kind"], preset } : null;
  const choose = async () => {
    const r = await pickMedia(kind === "video" ? "videos" : "images");
    if (r === "denied") { setErr(t("mobile.photosDenied")); return; }
    if (!r) return;
    if (kind === "animated_image" && !/^image\/(gif|webp)$/.test(r.type)) { setErr(t("errors.animated_media_required")); return; }
    const bad = checkFile(r, "profile_bg", await getLimits());
    if (bad) { setErr(errorText(bad, t)); return; }
    setErr(null); setFile(r);
  };
  const apply = async () => {
    setBusy(true); setErr(null);
    try {
      let body: Record<string, string>;
      if (isMedia) {
        if (!file) throw new Error(t("decor.pickFile"));
        const up = await uploadUri(file, { purpose: "profile_bg" }, { onProgress: setPct });
        setPct(1);
        await waitReady(up.media.id, 30 * 60_000);
        body = { kind, mediaId: up.media.id };
      } else {
        if (!preset || !list.includes(preset)) throw new Error(t("decor.pickPreset"));
        body = { kind, preset };
      }
      await api("/me/profile-background", { method: "PUT", body });
      setFile(null); toast(t("common.saved")); onChanged();
    } catch (e) { setErr(e instanceof Error && !("status" in e) ? e.message : errorText(e, t)); } finally { setBusy(false); setPct(null); }
  };
  const remove = async () => {
    setBusy(true); setErr(null);
    try { await api("/me/profile-background", { method: "DELETE" }); toast(t("common.saved")); onChanged(); } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <View style={{ gap: S(1.25) }}>
      <Row style={{ justifyContent: "space-between" }}><Txt variant="label">{t("decor.background")}</Txt><Txt variant="faint" testID="bg-until">{untilText}</Txt></Row>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: S(1) }}>
        {kinds.map((k) => <View key={k} testID={`bg-kind-${k}`}><Chip label={t(`decor.kinds.${k}`)} active={k === kind} onPress={() => { setKind(k); setFile(null); setPreset(undefined); }} /></View>)}
      </ScrollView>
      <View testID="bg-preview" style={{ aspectRatio: 3, borderRadius: R.lg, overflow: "hidden", backgroundColor: C.surface2, borderWidth: 1, borderColor: C.border }}>
        {preview && <ProfileBackground key={`${preview.kind}-${preview.preset}-${preview.url}`} bg={preview} />}
      </View>
      {list.length > 0 && <Row style={{ flexWrap: "wrap" }}>
        {list.map((x) => (
          <Pressable key={x} testID={`bg-preset-${x}`} onPress={() => setPreset(x)} accessibilityRole="button" accessibilityLabel={t(`decor.presets.${x}`)} accessibilityState={{ selected: preset === x }}
            style={{ width: 72, height: 40, borderRadius: R.sm, overflow: "hidden", borderWidth: 2, borderColor: preset === x ? C.gold : "transparent" }}>
            <PresetSwatch preset={x} />
          </Pressable>
        ))}
      </Row>}
      {kind === "tier" && list.length === 0 && <Txt variant="faint">{t("errors.account_type_required")}</Txt>}
      {isMedia && <View style={{ gap: 4 }}>
        <Button small kind="secondary" icon="image" title={t("decor.pickFile")} onPress={choose} testID="bg-pick" />
        <Txt variant="faint">{t(kind === "video" ? "decor.videoHint" : "decor.animHint")}</Txt>
      </View>}
      <Progress pct={pct} />
      {err && <Notice text={err} />}
      <Row>
        <Button small title={t("decor.apply")} onPress={apply} loading={busy} disabled={busy} testID="bg-apply" style={{ flex: 1 }} />
        {cur && <Button small kind="danger" title={t("decor.removeBg")} onPress={remove} disabled={busy} testID="bg-remove" style={{ flex: 1 }} />}
      </Row>
    </View>
  );
}

function CropVideo({ uri, style }: { uri: string; style: object }) {
  const player = useVideoPlayer(uri, (pl) => setProps(pl, { loop: true, muted: true }));
  useEffect(() => { player.play(); }, [player]);
  return <VideoView player={player} style={style} contentFit="fill" nativeControls={false} />;
}

function AvatarAnimEditor({ p, untilText, onChanged }: { p: P; untilText: string; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [file, setFile] = useState<Picked | null>(null);
  const [c, setC] = useState({ cx: 0.5, cy: 0.5, cs: 1 });
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const choose = async () => {
    const r = await pickMedia("both");
    if (r === "denied") { setErr(t("mobile.photosDenied")); return; }
    if (!r) return;
    if (r.kind === "image" && !/^image\/(gif|webp)$/.test(r.type)) { setErr(t("errors.animated_media_required")); return; }
    const bad = checkFile(r, "avatar_anim", await getLimits());
    if (bad) { setErr(errorText(bad, t)); return; }
    setErr(null); setFile(r); setC({ cx: 0.5, cy: 0.5, cs: 1 });
  };
  // نفس حساب مربع القص في الخادم (cropBox) حتى تطابق المعاينة النتيجة
  const SZ = 128;
  const box = file && file.width && file.height ? (() => {
    const side = Math.min(file.width, file.height) * c.cs;
    return { side, left: Math.min(file.width - side, Math.max(0, c.cx * file.width - side / 2)), top: Math.min(file.height - side, Math.max(0, c.cy * file.height - side / 2)) };
  })() : null;
  const mediaStyle = box && file ? { position: "absolute" as const, width: (file.width * SZ) / box.side, height: (file.height * SZ) / box.side, left: -(box.left * SZ) / box.side, top: -(box.top * SZ) / box.side } : StyleSheet.absoluteFill;
  const save = async () => {
    if (!file) return;
    setBusy(true); setErr(null);
    try {
      const up = await uploadUri(file, { purpose: "avatar_anim", cx: c.cx.toFixed(3), cy: c.cy.toFixed(3), cs: c.cs.toFixed(3) }, { onProgress: setPct });
      setPct(1);
      await waitReady(up.media.id, 10 * 60_000);
      await api("/me/animated-avatar", { method: "PUT", body: { mediaId: up.media.id } });
      setFile(null); toast(t("common.saved")); onChanged();
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); setPct(null); }
  };
  const remove = async () => {
    setBusy(true); setErr(null);
    try { await api("/me/animated-avatar", { method: "DELETE" }); toast(t("common.saved")); onChanged(); } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <View style={{ gap: S(1.25) }}>
      <Row style={{ justifyContent: "space-between" }}><Txt variant="label">{t("decor.avatar")}</Txt><Txt variant="faint" testID="avatar-until">{untilText}</Txt></Row>
      <Button small kind="secondary" icon="image" title={t("decor.pickAvatar")} onPress={choose} testID="avatar-anim-pick" />
      <Txt variant="faint">{t("decor.avatarHint")}</Txt>
      {file && <View style={{ alignItems: "center", gap: S(1) }}>
        <View testID="crop-preview" style={{ width: SZ, height: SZ, borderRadius: SZ / 2, overflow: "hidden", backgroundColor: C.surface2 }}>
          {file.kind === "video" ? <CropVideo uri={file.uri} style={mediaStyle} /> : <Image source={{ uri: file.uri }} style={mediaStyle} contentFit="fill" />}
        </View>
        <View style={{ alignSelf: "stretch", gap: S(0.5) }}>
          <Slider label={t("decor.crop.cs")} value={c.cs} min={0.2} max={1} step={0.01} onChange={(v) => setC((x) => ({ ...x, cs: v }))} testID="crop-cs" format={(v) => `${Math.round(100 / v)}%`} />
          <Slider label={t("decor.crop.cx")} value={c.cx} min={0} max={1} step={0.01} onChange={(v) => setC((x) => ({ ...x, cx: v }))} testID="crop-cx" format={(v) => `${Math.round(v * 100)}%`} />
          <Slider label={t("decor.crop.cy")} value={c.cy} min={0} max={1} step={0.01} onChange={(v) => setC((x) => ({ ...x, cy: v }))} testID="crop-cy" format={(v) => `${Math.round(v * 100)}%`} />
        </View>
      </View>}
      <Progress pct={pct} />
      {err && <Notice text={err} />}
      <Row>
        <Button small title={t("decor.saveAvatar")} onPress={save} loading={busy} disabled={busy || !file} testID="avatar-anim-save" style={{ flex: 1 }} />
        {!!p.avatarAnimUrl && <Button small kind="danger" title={t("decor.removeAvatar")} onPress={remove} disabled={busy} testID="avatar-anim-remove" style={{ flex: 1 }} />}
      </Row>
    </View>
  );
}
