import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { timeAgo } from "@whsto/i18n";
import { api } from "../../../lib/api";
import { errorText } from "../../../lib/errors";
import { useI18n } from "../../../lib/i18n";
import { useAsync } from "../../../lib/useAsync";
import { getSocket, holdSocket } from "../../../lib/realtime";
import { VideoSurface, screenShareSupported } from "../../../lib/rtc";
import { useRtc, type RtcPeer } from "../../../lib/useRtc";
import { C, F, FONT, R, S } from "../../../lib/theme";
import { channelIcon, isVoiceChannel, type Channel, type ChannelMsg, type CommunityDetail } from "../../../components/communities";
import { RichText } from "../../../components/Post";
import { RoundBtn } from "../../../components/Calls";
import { Avatar, Button, Empty, ErrorState, Header, IconButton, Loading, Notice, Row, Screen, Txt, useToast } from "../../../components/ui";
import { Icon } from "../../../components/Icon";
import { useComposerInset } from "../../../lib/keyboard";

/** قناة مجتمع (نفس /c/:id/:channelId في الويب): محادثة نصية لحظية، أو قناة صوت/فيديو/منصة عبر LiveKit */
export default function ChannelScreen() {
  const { t } = useI18n();
  const { id = "", channelId = "" } = useLocalSearchParams<{ id: string; channelId: string }>();
  const s = useAsync(() => api<CommunityDetail>(`/communities/${encodeURIComponent(id)}`), [id]);
  const ch = s.data?.channels?.find((c) => c.id === channelId);
  return (
    <Screen>
      <Header title={ch ? ch.name : t("communities.channels")} sub={s.data?.community.name} onBack={() => router.back()} />
      {s.error ? <ErrorState error={s.error} onRetry={s.reload} /> : !s.data ? <Loading /> : !ch ? <Empty icon="lock" title={t("communities.joinToSee")} /> : isVoiceChannel(ch.type) ? <VoiceChannel channel={ch} /> : <ChannelChat channel={ch} />}
    </Screen>
  );
}

function ChannelChat({ channel }: { channel: Channel }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<ChannelMsg[]>([]); // الأحدث أولاً (قائمة مقلوبة)
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<{ loading: boolean; error: unknown }>({ loading: true, error: null });
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const load = useCallback(async (c?: string | null) => {
    setState({ loading: true, error: null });
    try {
      const r = await api<{ items: ChannelMsg[]; nextCursor: string | null }>(`/channels/${channel.id}/messages`, { query: { cursor: c ?? undefined } });
      setItems((x) => (c ? [...x, ...r.items.filter((m) => !x.some((y) => y.id === m.id))] : r.items));
      setCursor(r.nextCursor);
      setState({ loading: false, error: null });
    } catch (e) { setState({ loading: false, error: e }); }
  }, [channel.id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const so = getSocket();
    if (!so) return;
    const sub = () => so.emit("channel:subscribe", { channelId: channel.id });
    sub();
    const onM = (m: ChannelMsg & { channelId: string }) => { if (m.channelId === channel.id) setItems((x) => (x.some((y) => y.id === m.id) ? x : [m, ...x])); };
    const onD = (p: { id: string }) => setItems((x) => x.filter((m) => m.id !== p.id));
    const onU = (m: ChannelMsg) => setItems((x) => x.map((y) => (y.id === m.id ? { ...y, ...m, author: y.author } : y)));
    so.on("channel:message", onM); so.on("channel:message-deleted", onD); so.on("channel:message-updated", onU); so.on("connect", sub);
    return () => { so.emit("channel:unsubscribe", { channelId: channel.id }); so.off("channel:message", onM); so.off("channel:message-deleted", onD); so.off("channel:message-updated", onU); so.off("connect", sub); };
  }, [channel.id]);
  const send = async () => {
    const b = body.trim();
    if (!b || sending) return;
    setBody(""); setSending(true);
    try { const r = await api<{ message: ChannelMsg }>(`/channels/${channel.id}/messages`, { body: { body: b } }); if (r.message) setItems((x) => (x.some((y) => y.id === r.message.id) ? x : [r.message, ...x])); }
    catch (x) { toast(errorText(x, t)); setBody(b); } finally { setSending(false); }
  };
  const bottomInset = useComposerInset();
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      {!!channel.topic && <Row gap={0.75} style={{ paddingHorizontal: S(2), paddingBottom: S(1) }}><Icon name={channelIcon(channel.type)} size={14} color={C.faint} /><Txt variant="faint" numberOfLines={2} style={{ flex: 1 }}>{channel.topic}</Txt></Row>}
      {state.error && items.length === 0 ? <ErrorState error={state.error} onRetry={() => load()} /> : state.loading && items.length === 0 ? <Loading /> : (
        <FlatList data={items} keyExtractor={(m) => m.id} inverted={items.length > 0} keyboardShouldPersistTaps="handled"
          onEndReached={() => { if (cursor && !state.loading) load(cursor); }} onEndReachedThreshold={0.3}
          contentContainerStyle={{ padding: S(2), gap: S(1.5), flexGrow: 1 }}
          ListEmptyComponent={<Empty icon={channelIcon(channel.type)} title={t("communities.noMessages")} />}
          renderItem={({ item: m }) => (
            <Row gap={1.25} style={{ alignItems: "flex-start" }}>
              <Avatar uri={m.author.avatarUrl} name={m.author.displayName} size={36} userId={m.author.id} />
              <View style={{ flex: 1, gap: 2 }}>
                <Row gap={0.75}><Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1, fontSize: F.sm }}>{m.author.displayName}</Txt><Txt variant="faint">{timeAgo(m.createdAt, t)}</Txt></Row>
                {!!m.body && <RichText text={m.body} />}
              </View>
            </Row>
          )} />
      )}
      <Row style={{ paddingHorizontal: S(2), paddingTop: S(1), paddingBottom: S(1) + bottomInset, borderTopWidth: 1, borderTopColor: C.border, alignItems: "flex-end" }}>
        <TextInput value={body} onChangeText={setBody} placeholder={`#${channel.name}`} placeholderTextColor={C.faint} multiline maxLength={4000} accessibilityLabel={channel.name}
          style={{ flex: 1, minWidth: 0, minHeight: 46, maxHeight: 120, borderRadius: R.lg, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, color: C.text, fontFamily: FONT.regular, fontSize: F.md, paddingHorizontal: S(1.5), paddingVertical: 11, textAlignVertical: "top" }} />
        <IconButton name="send" label={t("common.send")} onPress={send} disabled={!body.trim() || sending} filled />
      </Row>
    </KeyboardAvoidingView>
  );
}

type Join = { url: string; token: string; canSpeak: boolean; canScreenShare: boolean };

function PeerTile({ peer, width }: { peer: RtcPeer; width: number }) {
  const { t } = useI18n();
  const video = peer.screen ?? peer.camera;
  return (
    <View style={{ width, aspectRatio: 1, borderRadius: R.lg, overflow: "hidden", backgroundColor: "#16121F", alignItems: "center", justifyContent: "center" }}>
      {video ? <VideoSurface track={video} mirror={peer.isLocal && !peer.screen} fit={peer.screen ? "contain" : "cover"} style={StyleSheet.absoluteFill} /> : <Avatar name={peer.name} size={Math.min(84, width * 0.45)} />}
      <View style={{ position: "absolute", bottom: 6, start: 6, end: 6, flexDirection: "row", alignItems: "center", gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, maxWidth: "100%" }}>
          {!peer.micOn && <Icon name="mic-off" size={12} color="#fff" />}
          <Text numberOfLines={1} style={{ color: "#fff", fontSize: 12, fontFamily: FONT.medium }}>{peer.isLocal ? t("rtc.you") : peer.name}</Text>
        </View>
      </View>
      {peer.speaking && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderWidth: 3, borderColor: C.success, borderRadius: R.lg }]} />}
    </View>
  );
}

function VoiceChannel({ channel }: { channel: Channel }) {
  const { t } = useI18n();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const [join, setJoin] = useState<Join | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(channel.voice.length);
  const joined = useRef<string | null>(null);
  const isVideo = channel.type === "video";
  // القناة الصوتية تبقى متصلة حين ينتقل التطبيق إلى الخلفية
  useEffect(() => holdSocket(), []);
  const rtc = useRtc(join ? { url: join.url, token: join.token } : null, { mic: !!join?.canSpeak && channel.type !== "stage", camera: false, speaker: true });
  useEffect(() => {
    const so = getSocket();
    if (!so) return;
    const sub = () => so.emit("channel:subscribe", { channelId: channel.id });
    sub();
    const h = (p: { channelId: string; participants: unknown[] }) => { if (p.channelId === channel.id) setCount(p.participants.length); };
    so.on("voice:state", h); so.on("connect", sub);
    return () => { so.emit("channel:unsubscribe", { channelId: channel.id }); so.off("voice:state", h); so.off("connect", sub); };
  }, [channel.id]);
  // مغادرة القناة على الخادم عند الخروج من الشاشة (وإبقاء الشاشة مضاءة أثناء الاتصال)
  useEffect(() => () => { if (joined.current) api(`/channels/${joined.current}/voice/leave`, { body: {} }).catch(() => {}); }, []);
  useEffect(() => {
    if (!join) return;
    activateKeepAwakeAsync("whsto-channel").catch(() => {});
    return () => { deactivateKeepAwake("whsto-channel").catch(() => {}); };
  }, [join]);
  const connect = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ rtc: { url: string; token: string }; canSpeak: boolean; canScreenShare: boolean }>(`/channels/${channel.id}/voice/join`, { body: {} });
      joined.current = channel.id;
      setJoin({ ...r.rtc, canSpeak: r.canSpeak, canScreenShare: r.canScreenShare });
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  const leave = () => {
    setJoin(null);
    if (joined.current) { api(`/channels/${joined.current}/voice/leave`, { body: {} }).catch(() => {}); joined.current = null; }
  };
  const toggle = async (fn: (on: boolean) => Promise<boolean>, on: boolean, deniedKey: string) => { if (!(await fn(on)) && on) toast(t(deniedKey)); };
  if (!join) return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: S(4), gap: S(2) }}>
      <View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: C.purpleSoft, alignItems: "center", justifyContent: "center" }}><Icon name={channelIcon(channel.type)} size={34} color={C.violet} /></View>
      <Txt variant="title" style={{ textAlign: "center" }}>{channel.name}</Txt>
      <Txt variant="muted" style={{ textAlign: "center" }}>{count} {t("communities.inVoice")}</Txt>
      {!!channel.topic && <Txt variant="faint" style={{ textAlign: "center" }}>{channel.topic}</Txt>}
      {!!err && <Notice text={errorText(err, t)} />}
      <Button title={t("communities.joinVoice")} icon={isVideo ? "video" : "mic"} loading={busy} onPress={connect} />
    </View>
  );
  const cols = rtc.peers.length <= 1 ? 1 : 2;
  const tile = (width - S(2) * 2 - S(1) * (cols - 1)) / cols;
  return (
    <View style={{ flex: 1 }}>
      <Row gap={0.75} style={{ paddingHorizontal: S(2), paddingBottom: S(1) }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: rtc.state === "connected" ? C.success : rtc.state === "error" ? C.danger : C.gold }} />
        <Txt variant="faint" style={{ flex: 1 }}>{rtc.state === "connected" ? `${t("rtc.connected")} · ${count} ${t("communities.inVoice")}` : rtc.state === "reconnecting" ? t("rtc.reconnecting") : rtc.state === "error" ? t("rtc.failed") : t("rtc.connecting")}</Txt>
      </Row>
      {rtc.state === "error" ? <ErrorState error={new Error(t("rtc.failed"))} onRetry={() => { const j = join; setJoin(null); setTimeout(() => setJoin(j), 50); }} /> : (
        <ScrollView contentContainerStyle={{ padding: S(2), paddingTop: 0, flexDirection: "row", flexWrap: "wrap", gap: S(1) }}>
          {rtc.peers.map((p) => <PeerTile key={p.identity} peer={p} width={tile} />)}
        </ScrollView>
      )}
      {!join.canSpeak && <View style={{ paddingHorizontal: S(2), paddingBottom: S(1) }}><Notice kind="info" text={t("rooms.audience")} /></View>}
      <Row gap={2} style={{ justifyContent: "center", paddingVertical: S(2), borderTopWidth: 1, borderTopColor: C.border, flexWrap: "wrap" }}>
        {join.canSpeak && <RoundBtn icon={rtc.micOn ? "mic" : "mic-off"} label={t("rtc.mic")} selected={rtc.micOn} disabled={rtc.state !== "connected"} onPress={() => toggle(rtc.setMic, !rtc.micOn, "rtc.micDenied")} />}
        {join.canSpeak && isVideo && <RoundBtn icon="video" label={t("rtc.camera")} selected={rtc.camOn} disabled={rtc.state !== "connected"} onPress={() => toggle(rtc.setCamera, !rtc.camOn, "rtc.camDenied")} />}
        {join.canSpeak && isVideo && rtc.camOn && <RoundBtn icon="refresh" label={t("rtc.flip")} onPress={rtc.flipCamera} />}
        {join.canSpeak && join.canScreenShare && screenShareSupported && <RoundBtn icon="screen" label={rtc.screenOn ? t("rtc.stopScreen") : t("rtc.screen")} selected={rtc.screenOn} disabled={rtc.state !== "connected"} onPress={() => toggle(rtc.setScreen, !rtc.screenOn, "rtc.screenDenied")} />}
        <RoundBtn icon="phone-off" label={t("rooms.leave")} bg={C.danger} fg="#fff" onPress={leave} />
      </Row>
    </View>
  );
}
