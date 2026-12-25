import { useEffect, useMemo, useState } from "react";
import { Linking, Pressable, TextInput, View, Switch } from "react-native";
import { Image } from "expo-image";
import { api, abs } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { getSocket } from "../../lib/realtime";
import { uuid } from "../../lib/uuid";
import { confirmAction } from "../../lib/confirm";
import { ago, directionsUrl, fitView, metersToPx, openMapUrl, tilesFor, type LatLng } from "../../lib/geo";
import { getPosition, isSharingHere, onLiveSharesChange, startLocal, stopShare } from "../../lib/liveShare";
import { C, FONT, R, S } from "../../lib/theme";
import { Button, Row, Sheet, Txt, useToast } from "../ui";
import { Icon } from "../Icon";
import { Choice, clock } from "./Ephemeral";

export type Loc = { live: boolean; active?: boolean; lat: number | null; lng: number | null; accuracy: number | null; label?: string | null; heading?: number | null; durationSec?: number | null; updatedAt?: string | null; expiresAt?: string | null; stoppedAt?: string | null; dest?: { lat: number; lng: number; radius: number; label: string | null; atDest: boolean | null } | null };
type Pin = LatLng & { id: string; avatar?: string | null; accuracy?: number | null; me?: boolean };
/** سياسة OSM تطلب تعريف التطبيق في طلبات البلاطات */
const TILE_HEADERS = { "User-Agent": "WHSTO/1.0 (+https://www.whsto.com)" };

/** خريطة خفيفة من بلاطات OSM: علامات، نطاق الدقة، واختيار نقطة باللمس */
export function MiniMap({ pins, width, height, zoom, circle, onPick, testID }: { pins: Pin[]; width: number; height: number; zoom?: number; circle?: LatLng & { radius: number }; onPick?: (p: LatLng) => void; testID?: string }) {
  const { t } = useI18n();
  const v = fitView([...pins, ...(circle ? [circle] : [])], width, height, zoom ?? 16);
  const { tiles, toScreen, toLatLng } = tilesFor(v.center, v.z, width, height);
  const body = (
    <View testID={testID} style={{ width, height, overflow: "hidden", borderRadius: R.md, backgroundColor: "#1d2430", direction: "ltr" }}>
      {tiles.map((tl) => <Image key={tl.key} source={{ uri: tl.url, headers: TILE_HEADERS }} style={{ position: "absolute", left: tl.left, top: tl.top, width: 256, height: 256 }} cachePolicy="memory-disk" />)}
      {circle && (() => { const c = toScreen(circle); const r = metersToPx(circle.radius, circle.lat, v.z); return <View pointerEvents="none" style={{ position: "absolute", left: c.x - r, top: c.y - r, width: r * 2, height: r * 2, borderRadius: r, borderWidth: 2, borderStyle: "dashed", borderColor: C.gold, backgroundColor: "rgba(229,178,58,0.14)" }} />; })()}
      {pins.map((p) => {
        const s = toScreen(p);
        const r = p.accuracy ? Math.min(metersToPx(p.accuracy, p.lat, v.z), width) : 0;
        return (
          <View key={p.id} pointerEvents="none" style={{ position: "absolute", left: 0, top: 0 }}>
            {r > 8 && <View style={{ position: "absolute", left: s.x - r, top: s.y - r, width: r * 2, height: r * 2, borderRadius: r, backgroundColor: "rgba(66,133,232,0.18)", borderWidth: 1, borderColor: "rgba(66,133,232,0.55)" }} />}
            <View style={{ position: "absolute", left: s.x - 17, top: s.y - 34, width: 34, height: 34, borderRadius: 17, borderBottomLeftRadius: 4, transform: [{ rotate: "-45deg" }], backgroundColor: p.me ? C.blue : C.purple, borderWidth: 2, borderColor: "#fff", alignItems: "center", justifyContent: "center" }}>
              <View style={{ transform: [{ rotate: "45deg" }] }}>
                {p.avatar ? <Image source={{ uri: abs(p.avatar) }} style={{ width: 26, height: 26, borderRadius: 13 }} /> : <Icon name="location" size={16} color="#fff" />}
              </View>
            </View>
          </View>
        );
      })}
      <View pointerEvents="none" style={{ position: "absolute", right: 0, bottom: 0, backgroundColor: "rgba(255,255,255,0.75)", paddingHorizontal: 5, borderTopLeftRadius: 4 }}>
        <Txt style={{ fontSize: 10, color: "#222" }}>{t("loc.attribution")}</Txt>
      </View>
    </View>
  );
  return onPick ? <Pressable onPress={(e) => onPick(toLatLng(e.nativeEvent.locationX, e.nativeEvent.locationY))}>{body}</Pressable> : body;
}

const DUR: Array<[number, string]> = [[900, "loc.m15"], [3600, "loc.h1"], [8 * 3600, "loc.h8"]];

function OptionCard({ on, icon, title, hint, onPress, testID }: { on: boolean; icon: string; title: string; hint: string; onPress: () => void; testID: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: S(1.5), padding: S(1.5), borderRadius: R.md, borderWidth: on ? 2 : 1, borderColor: on ? C.purple : C.border, backgroundColor: C.surface2 }}>
      <Icon name={icon} size={20} color={on ? C.purple : C.text} />
      <View style={{ flex: 1, gap: 2 }}><Txt variant="bold">{title}</Txt><Txt variant="faint">{hint}</Txt></View>
    </Pressable>
  );
}

export function LocationSheet({ conversationId, onClose, onSent }: { conversationId: string; onClose: () => void; onSent: (m: any) => void }) {
  const { t, rtl } = useI18n();
  const toast = useToast();
  const [pos, setPos] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const [err, setErr] = useState<"denied" | "unavailable" | null>(null);
  const [mode, setMode] = useState<"static" | "live">("static");
  const [dur, setDur] = useState(900);
  const [custom, setCustom] = useState(false);
  const [destOn, setDestOn] = useState(false);
  const [dest, setDest] = useState<LatLng | null>(null);
  const [radius, setRadius] = useState(200);
  const [destLabel, setDestLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [w, setW] = useState(300);
  useEffect(() => { getPosition().then(setPos).catch((e: { code?: number }) => setErr(e?.code === 1 ? "denied" : "unavailable")); }, []);
  const send = async () => {
    if (!pos) return;
    setBusy(true);
    try {
      const body: Record<string, unknown> = { lat: pos.lat, lng: pos.lng, accuracy: Math.round(pos.accuracy), clientId: uuid() };
      if (mode === "live") body.live = { durationSec: dur, ...(destOn && dest ? { dest: { lat: dest.lat, lng: dest.lng, radius, ...(destLabel.trim() ? { label: destLabel.trim() } : {}) } } : {}) };
      const r = await api<{ message: any }>(`/conversations/${conversationId}/location`, { body });
      if (mode === "live" && r.message.location?.expiresAt) await startLocal(r.message.id, r.message.location.expiresAt);
      onSent(r.message); onClose();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const input = { height: 44, borderRadius: R.md, backgroundColor: C.surface2, color: C.text, paddingHorizontal: S(1.5), fontFamily: FONT.regular, textAlign: (rtl ? "right" : "left") as "right" | "left" };
  return (
    <Sheet title={t("loc.share")} onClose={onClose}>
      <View testID="loc-sheet" style={{ gap: S(1.5) }} onLayout={(e) => setW(Math.floor(e.nativeEvent.layout.width))}>
        {err ? <Txt testID="loc-error" style={{ color: C.danger }}>{t(`loc.${err}`)}</Txt>
          : !pos ? <Txt variant="muted">{t("loc.locating")}</Txt>
          : <MiniMap testID="loc-preview" width={w} height={190} pins={[{ id: "me", lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy, me: true }]} circle={mode === "live" && destOn && dest ? { ...dest, radius } : undefined} zoom={mode === "live" && destOn ? 14 : 16} onPick={mode === "live" && destOn ? setDest : undefined} />}
        {pos && <Txt variant="faint">{t("loc.accuracy", { m: Math.round(pos.accuracy) })}</Txt>}
        <OptionCard testID="loc-mode-static" on={mode === "static"} icon="location" title={t("loc.current")} hint={t("loc.currentHint")} onPress={() => setMode("static")} />
        <OptionCard testID="loc-mode-live" on={mode === "live"} icon="clock" title={t("loc.live")} hint={t("loc.liveHint")} onPress={() => setMode("live")} />
        {mode === "live" && <>
          <Choice testID="loc-duration" label={t("loc.duration")} value={custom ? -1 : dur} items={[...DUR.map(([s, k]) => [s, t(k)] as [number, string]), [-1, t("loc.custom")]]} onChange={(v) => { if (v === -1) { setCustom(true); setDur(1800); } else { setCustom(false); setDur(v); } }} />
          {custom && <TextInput keyboardType="number-pad" defaultValue="30" placeholder={t("loc.customMin")} placeholderTextColor={C.faint} accessibilityLabel={t("loc.customMin")} style={input} onChangeText={(x) => { const n = Math.round(Number(x)); if (n >= 1 && n <= 1440) setDur(n * 60); }} />}
          <Row gap={1} style={{ alignItems: "flex-start" }}>
            <Switch testID="loc-dest" value={destOn} onValueChange={(v) => { setDestOn(v); if (v && !dest && pos) setDest({ lat: pos.lat, lng: pos.lng }); }} accessibilityLabel={t("loc.dest")} />
            <View style={{ flex: 1 }}><Txt variant="bold">{t("loc.dest")}</Txt><Txt variant="faint">{t("loc.destHint")}</Txt></View>
          </Row>
          {destOn && <>
            <Choice testID="loc-radius" label={t("loc.radius")} value={radius} items={[100, 200, 500, 1000].map((m) => [m, `${m} m`] as [number, string])} onChange={setRadius} />
            <TextInput maxLength={80} value={destLabel} onChangeText={setDestLabel} placeholder={t("loc.destLabel")} placeholderTextColor={C.faint} accessibilityLabel={t("loc.destLabel")} style={input} />
          </>}
        </>}
        <Row gap={0.5} style={{ alignItems: "flex-start" }}><Icon name="info" size={14} color={C.faint} /><Txt variant="faint" style={{ flex: 1 }}>{t("loc.privacy")}</Txt></Row>
        <Button testID="loc-send" title={mode === "live" ? t("loc.start") : t("loc.send")} loading={busy} disabled={!pos || busy || (mode === "live" && destOn && !dest)} onPress={() => void send()} />
      </View>
    </Sheet>
  );
}

export function LocationBubble({ m, now, mine }: { m: { id: string; location?: Loc | null; sender?: { avatarUrl?: string | null } }; now: number; mine: boolean }) {
  const { t } = useI18n();
  const [, force] = useState(0);
  useEffect(() => onLiveSharesChange(() => force((x) => x + 1)), []);
  const l = m.location;
  const sub = mine ? "#E8E0FF" : C.muted;
  if (!l) return <Txt variant="muted">{t("messages.deleted")}</Txt>;
  const active = l.live && l.active && l.lat != null && (!l.expiresAt || new Date(l.expiresAt).getTime() > now);
  if (l.live && !active) return <Row testID="loc-ended" gap={0.75}><Icon name="location" size={18} color={sub} /><Txt style={{ color: sub, fontStyle: "italic" }}>{t("loc.ended")}</Txt></Row>;
  const p = { lat: l.lat!, lng: l.lng! };
  const stop = async () => { if (await confirmAction(t("loc.stop"), t("loc.stopConfirm"), t("loc.stop"), t("common.cancel"))) void stopShare(m.id); };
  return (
    <View testID={l.live ? "loc-live" : "loc-static"} style={{ gap: S(0.75), width: 240 }}>
      <Pressable onPress={() => void Linking.openURL(openMapUrl(p))} accessibilityRole="link" accessibilityLabel={t("loc.openMap")}>
        <MiniMap width={240} height={130} pins={[{ id: m.id, ...p, accuracy: l.accuracy, avatar: l.live ? m.sender?.avatarUrl : undefined }]} circle={l.dest ? { lat: l.dest.lat, lng: l.dest.lng, radius: l.dest.radius } : undefined} zoom={l.dest ? 14 : 16} />
      </Pressable>
      <Txt variant="bold" style={mine ? { color: "#fff" } : undefined}>{l.live ? t("loc.liveTitle") : l.label || t("loc.static")}</Txt>
      {l.live ? <Txt testID="loc-meta" variant="faint" style={{ color: sub }}>{t("loc.remaining", { t: clock(new Date(l.expiresAt!).getTime() - now) })} · {t("loc.updated", { t: ago(l.updatedAt, now, t) })}{l.dest?.atDest ? ` · ${t("loc.atDest")}` : ""}</Txt>
        : l.accuracy ? <Txt variant="faint" style={{ color: sub }}>{t("loc.accuracy", { m: Math.round(l.accuracy) })}</Txt> : null}
      <Row gap={1}>
        <Button small kind="secondary" title={t("loc.directions")} onPress={() => void Linking.openURL(directionsUrl(p))} />
        {l.live && mine && <Button testID="loc-stop" small kind="danger" title={t("loc.stop")} onPress={() => void stop()} />}
      </Row>
      {l.live && mine && !isSharingHere(m.id) && <Txt variant="faint" style={{ color: sub }}>{t("loc.paused")}</Txt>}
    </View>
  );
}

type LiveItem = { messageId: string; user?: { id: string; displayName: string; avatarUrl: string | null }; lat: number; lng: number; accuracy: number | null; updatedAt: string; expiresAt: string; mine: boolean; dest: Loc["dest"] };

export function LiveMapSheet({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const { t } = useI18n();
  const [items, setItems] = useState<LiveItem[] | null>(null);
  const [now, setNow] = useState(Date.now());
  const [w, setW] = useState(300);
  useEffect(() => {
    let alive = true;
    api<{ items: LiveItem[] }>(`/conversations/${conversationId}/locations`).then((r) => alive && setItems(r.items)).catch(() => alive && setItems([]));
    const s = getSocket();
    const up = (p: { messageId: string; conversationId: string; lat: number; lng: number; accuracy: number | null; updatedAt: string }) => { if (p.conversationId === conversationId) setItems((x) => (x ?? []).map((i) => (i.messageId === p.messageId ? { ...i, lat: p.lat, lng: p.lng, accuracy: p.accuracy, updatedAt: p.updatedAt } : i))); };
    const stop = (p: { messageId: string; conversationId: string }) => { if (p.conversationId === conversationId) setItems((x) => (x ?? []).filter((i) => i.messageId !== p.messageId)); };
    s?.on("location:update", up); s?.on("location:stopped", stop);
    const tm = setInterval(() => setNow(Date.now()), 15000);
    return () => { alive = false; s?.off("location:update", up); s?.off("location:stopped", stop); clearInterval(tm); };
  }, [conversationId]);
  const live = useMemo(() => (items ?? []).filter((i) => new Date(i.expiresAt).getTime() > now), [items, now]);
  return (
    <Sheet title={t("loc.map")} onClose={onClose}>
      <View testID="live-map" style={{ gap: S(1.5) }} onLayout={(e) => setW(Math.floor(e.nativeEvent.layout.width))}>
        {items === null ? <Txt variant="muted">{t("loc.locating")}</Txt> : !live.length ? <Txt testID="live-map-empty" variant="muted">{t("loc.mapEmpty")}</Txt> : <>
          <MiniMap width={w} height={260} pins={live.map((i) => ({ id: i.messageId, lat: i.lat, lng: i.lng, accuracy: i.accuracy, avatar: i.user?.avatarUrl, me: i.mine }))} />
          {live.map((i) => (
            <Row key={i.messageId} testID="live-map-item" gap={1.25}>
              {i.user?.avatarUrl ? <Image source={{ uri: abs(i.user.avatarUrl) }} style={{ width: 32, height: 32, borderRadius: 16 }} /> : <Icon name="location" size={20} color={C.text} />}
              <View style={{ flex: 1 }}>
                <Txt variant="bold">{i.mine ? t("loc.you") : i.user?.displayName}</Txt>
                <Txt variant="faint">{t("loc.updated", { t: ago(i.updatedAt, now, t) })} · {t("loc.remaining", { t: clock(new Date(i.expiresAt).getTime() - now) })}{i.dest?.atDest ? ` · ${t("loc.atDest")}` : ""}</Txt>
              </View>
              <Button small kind="secondary" title={t("loc.directions")} onPress={() => void Linking.openURL(directionsUrl(i))} />
            </Row>
          ))}
        </>}
      </View>
    </Sheet>
  );
}
