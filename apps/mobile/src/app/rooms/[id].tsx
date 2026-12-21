import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { confirmAction } from "../../lib/confirm";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { getSocket, holdSocket } from "../../lib/realtime";
import { useAsync } from "../../lib/useAsync";
import { useRtc } from "../../lib/useRtc";
import { C, R, S, glow, hexA } from "../../lib/theme";
import { ActionSheet, Avatar, Button, Card, Chip, Empty, ErrorState, Field, Header, IconButton, Loading, Notice, Row, Screen, Sheet, Txt, useToast, type SheetAction } from "../../components/ui";
import { FloatUp, useFx, type GiftEvent } from "../../components/motion";
import { Icon } from "../../components/Icon";
import { GiftPicker, giftIcon } from "../../components/Gifts";
import { REACTIONS, ROOM_GAMES, RoomForm, type Card as UserCard, type Member, type RoomDetail, type RoomMe, type Snap } from "../../components/rooms";
import { GamePanel } from "../games/[id]";

type Loc = { ar: string; en: string; fr: string };
type Float = { k: number; emoji: string; x: number };
type GiftEvt = { id: string; quantity: number; sender: UserCard; receiverId: string; receiver?: { id: string; displayName: string } | null; gift: { iconUrl: string; name: Loc } };
type Rtc = { url: string; token: string };

/** شاشة الغرفة الصوتية: نفس سلوك الويب (المقاعد، رفع اليد، الإشراف، الهدايا، الألعاب) مع صوت LiveKit أصلي */
export default function RoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const fx = useFx();
  const ins = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  // الغرفة الصوتية تبقى متصلة حين ينتقل التطبيق إلى الخلفية
  useEffect(() => holdSocket(), []);
  const first = useAsync(() => api<RoomDetail>(`/rooms/${id}`), [id]);
  const [snap, setSnap] = useState<Snap | null>(null);
  const [me, setMe] = useState<RoomMe | null>(null);
  const [rtc, setRtc] = useState<Rtc | null>(null);
  const [rtcMissing, setRtcMissing] = useState(false);
  const [joinErr, setJoinErr] = useState<unknown>(null);
  const [closed, setClosed] = useState(false);
  const [menu, setMenu] = useState<Member | null>(null);
  const [roomMenu, setRoomMenu] = useState(false);
  const [sheet, setSheet] = useState<null | "invite" | "settings" | "banned" | "game">(null);
  const [watching, setWatching] = useState<string | null>(null);
  const [giftTo, setGiftTo] = useState<Member | null>(null);
  const [floats, setFloats] = useState<Float[]>([]);
  const [giftFeed, setGiftFeed] = useState<{ id: string; text: string; icon: string }[]>([]);
  const voice = useRtc(rtc, { speaker: true });
  const joinedRef = useRef(false);
  const L = (n: Loc) => n[locale as keyof Loc] ?? n.en;

  const join = async () => {
    try {
      const r = await api<RoomDetail & { rtc: Rtc | null }>(`/rooms/${id}/join`, { body: {} });
      joinedRef.current = true;
      setSnap({ room: r.room, members: r.members, games: r.games }); setMe(r.me);
      setRtc((prev) => prev ?? r.rtc); // لا نعيد الاتصال الصوتي إن كان قائماً
      setRtcMissing(!r.rtc);
      setJoinErr(null);
    } catch (e) { setJoinErr(e); }
  };
  // بعد فشل الاتصال الصوتي: انضمام جديد يعطي رمزاً جديداً (صلاحية رمز الغرفة 10 دقائق) فيُعاد الاتصال به
  const retryVoice = async () => {
    try {
      const r = await api<RoomDetail & { rtc: Rtc | null }>(`/rooms/${id}/join`, { body: {} });
      setSnap({ room: r.room, members: r.members, games: r.games }); setMe(r.me);
      setRtc(r.rtc); setRtcMissing(!r.rtc);
    } catch (e) { toast(errorText(e, t)); }
  };

  useEffect(() => {
    if (!first.data) return;
    setSnap({ room: first.data.room, members: first.data.members, games: first.data.games });
    setMe(first.data.me);
    if (first.data.room.status === "closed") { setClosed(true); return; }
    join();
    return () => {
      if (joinedRef.current) api(`/rooms/${id}/leave`, { body: {} }).catch(() => {});
      joinedRef.current = false;
    };
  }, [first.data?.room.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const myId = user?.id;
  const members = useMemo(() => snap?.members ?? [], [snap]);
  const mine = members.find((m) => m.id === myId);
  const canModerate = !!me?.isAdmin || mine?.role === "host" || mine?.role === "moderator";
  const isHost = snap?.room.hostId === myId || !!me?.isAdmin;
  // معالجات الأحداث اللحظية تُسجَّل مرة واحدة؛ نقرأ الأعضاء من مرجع محدَّث حتى لا تظهر أسماء فارغة لمن انضم بعد تسجيلها
  const membersRef = useRef(members);
  useEffect(() => { membersRef.current = members; }, [members]);
  const nameOf = (uid: string) => membersRef.current.find((m) => m.id === uid)?.displayName ?? "";

  useEffect(() => {
    const so = getSocket();
    if (!so || !snap || closed) return;
    so.emit("voice:subscribe", { roomId: id });
    const onUpdate = (p: Snap) => { if (p.room.id === id) setSnap(p); };
    const onPresence = (p: { roomId: string; userId: string; username?: string; action: string }) => {
      if (p.roomId !== id || p.userId === myId) return;
      const name = p.username ?? nameOf(p.userId);
      if (name) toast(t(p.action === "joined" ? "rooms.joined" : "rooms.left", { name }));
    };
    const onHand = (p: { roomId: string; userId: string; username: string }) => { if (p.roomId === id && canModerate && p.userId !== myId) toast(t("rooms.handUp", { name: p.username })); };
    const onStage = (p: { roomId: string; seat: number | null }) => { if (p.roomId === id) toast(t(p.seat === null ? "rooms.youLeftStage" : "rooms.youAreSpeaker")); };
    const onMuted = (p: { roomId: string; muted: boolean }) => { if (p.roomId !== id) return; toast(t(p.muted ? "rooms.youWereMuted" : "rooms.youWereUnmuted")); if (p.muted) voice.setMic(false); };
    const onRole = (p: { roomId: string; role: string }) => { if (p.roomId === id) { toast(t("rooms.roleChanged")); setMe((m) => m && { ...m, role: p.role }); } };
    const onKicked = (p: { roomId: string; banned: boolean }) => {
      if (p.roomId !== id) return;
      joinedRef.current = false; voice.disconnect(); toast(t(p.banned ? "rooms.bannedMsg" : "rooms.kicked")); router.replace("/rooms");
    };
    const onClosed = (p: { roomId: string }) => { if (p.roomId === id) { joinedRef.current = false; voice.disconnect(); setClosed(true); } };
    const onReaction = (p: { roomId: string; emoji: string }) => {
      if (p.roomId !== id) return;
      const k = Date.now() + Math.random();
      setFloats((f) => [...f.slice(-14), { k, emoji: p.emoji, x: 8 + Math.random() * 78 }]);
    };
    const onGift = (p: GiftEvt & { roomId?: string }) => {
      const to = nameOf(p.receiverId);
      setGiftFeed((x) => [...x.slice(-3), { id: p.id, icon: p.gift.iconUrl, text: to ? `${p.sender.displayName} → ${to} · ${L(p.gift.name)} ×${p.quantity}` : `${p.sender.displayName} · ${L(p.gift.name)} ×${p.quantity}` }]);
      // المسرح المركزي: حركة SVGA + شريط المرسل/المستلم (الحدث نفسه لا يُعرض مرتين للمرسل)
      fx.play({ ...(p as unknown as GiftEvent), receiver: p.receiver ?? (to ? { id: p.receiverId ?? "", displayName: to } : undefined) });
      setTimeout(() => setGiftFeed((x) => x.filter((g) => g.id !== p.id)), 6000);
    };
    // بعد انقطاع الاتصال: إعادة الاشتراك وتأكيد الحضور
    const onReconnect = () => { so.emit("voice:subscribe", { roomId: id }); if (joinedRef.current) join(); };
    so.on("voice:update", onUpdate); so.on("voice:presence", onPresence); so.on("voice:hand", onHand); so.on("voice:stage", onStage); so.on("voice:muted", onMuted);
    so.on("voice:role", onRole); so.on("voice:kicked", onKicked); so.on("voice:closed", onClosed); so.on("voice:reaction", onReaction); so.on("voice:gift", onGift); so.io.on("reconnect", onReconnect);
    return () => {
      so.emit("voice:unsubscribe", { roomId: id });
      so.off("voice:update", onUpdate); so.off("voice:presence", onPresence); so.off("voice:hand", onHand); so.off("voice:stage", onStage); so.off("voice:muted", onMuted);
      so.off("voice:role", onRole); so.off("voice:kicked", onKicked); so.off("voice:closed", onClosed); so.off("voice:reaction", onReaction); so.off("voice:gift", onGift); so.io.off("reconnect", onReconnect);
    };
  }, [!!snap, closed, id, canModerate, myId]); // eslint-disable-line react-hooks/exhaustive-deps

  const call = async (path: string, body: object = {}, ok?: string) => {
    try { await api(`/rooms/${id}/${path}`, { body }); if (ok) toast(ok); return true; }
    catch (x) { toast(errorText(x, t)); return false; }
  };
  const toggleMic = async () => { if (!(await voice.setMic(!voice.micOn))) toast(t("rooms.micDenied")); };
  const leave = async () => { voice.disconnect(); joinedRef.current = false; await api(`/rooms/${id}/leave`, { body: {} }).catch(() => {}); router.back(); };
  const closeRoom = async () => {
    if (!(await confirmAction(t("rooms.close"), t("rooms.closeConfirm"), t("rooms.close"), t("common.cancel")))) return;
    if (await call("close")) { voice.disconnect(); joinedRef.current = false; setClosed(true); }
  };

  const peerOf = useMemo(() => new Map(voice.peers.map((p) => [p.identity, p])), [voice.peers]);
  const micState = (m: Member) => (m.mutedByMod ? "mod" : peerOf.get(m.id)?.micOn ? "on" : "off");
  const seats = useMemo(() => {
    const arr: (Member | null)[] = Array(snap?.room.seatCount ?? 0).fill(null);
    for (const m of members) if (m.seat !== null && m.seat < arr.length) arr[m.seat] = m;
    return arr;
  }, [snap, members]);
  const audience = members.filter((m) => m.seat === null).sort((a, b) => (a.handRaisedAt ? 0 : 1) - (b.handRaisedAt ? 0 : 1));

  if (first.loading && !first.data) return <Screen><Header title={t("rooms.title")} onBack={() => router.back()} /><Loading /></Screen>;
  if (first.error) return <Screen><Header title={t("rooms.title")} onBack={() => router.back()} /><ErrorState error={first.error} onRetry={first.reload} /></Screen>;
  if (!snap) return null;
  const r = snap.room;
  if (closed || r.status === "closed") {
    return <Screen><Header title={r.title} onBack={() => router.back()} /><Empty icon="mic" title={t("rooms.closed")} action={<Button small kind="secondary" title={t("common.back")} onPress={() => router.back()} />} /></Screen>;
  }
  const onStage = mine?.seat !== null && mine?.seat !== undefined;
  const seatW = Math.floor((width - S(4) - S(1) * 3) / 4);
  const status = rtcMissing ? { text: t("errors.rtc_not_configured"), color: C.gold }
    : voice.state === "connected" ? { text: t("rooms.connected"), color: C.success }
    : voice.state === "reconnecting" ? { text: t("rooms.reconnecting"), color: C.gold }
    : voice.state === "error" ? { text: t("rtc.failed"), color: C.danger } : { text: t("rooms.connecting"), color: C.muted };

  const roomActions: SheetAction[] = [
    ...(!r.isPrivate || canModerate ? [{ label: t("rooms.inviteFriend"), icon: "plus", onPress: () => setSheet("invite") }] : []),
    ...(canModerate ? [{ label: t("rooms.settings"), icon: "settings", onPress: () => setSheet("settings") }, { label: t("rooms.banned"), icon: "block", onPress: () => setSheet("banned") }] : []),
    ...(isHost ? [{ label: t("rooms.close"), icon: "x", destructive: true, onPress: closeRoom }] : []),
    { label: t("rooms.leave"), icon: "logout", destructive: true, onPress: leave },
  ];

  return (
    <Screen>
      <Header title={r.title} sub={r.topic ?? undefined} onBack={() => router.back()}
        right={<Row gap={0.25}>{r.isPrivate && <Icon name="lock" size={18} color={C.muted} />}<IconButton name="more" label={t("rooms.manage")} onPress={() => setRoomMenu(true)} /></Row>} />
      <ScrollView contentContainerStyle={{ padding: S(2), paddingTop: S(0.5), gap: S(1.5), paddingBottom: S(2) }}>
        {joinErr ? <ErrorState error={joinErr} onRetry={join} /> : (
          <Row gap={1} accessibilityLiveRegion="polite">
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: status.color }} />
            <Txt variant="small" style={{ color: status.color, flex: 1 }}>{status.text}</Txt>
            {voice.state === "error" && <Button small kind="secondary" title={t("common.retry")} icon="refresh" onPress={retryVoice} />}
            <Row gap={0.5}><Icon name="headphones" size={16} color={C.muted} /><Txt variant="muted">{t("rooms.present", { n: r.present })}</Txt></Row>
          </Row>
        )}

        <Card style={{ gap: S(1.5), overflow: "hidden" }}>
          <Txt variant="bold">{t("rooms.stage")}</Txt>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: S(1) }}>
            {seats.map((m, i) => {
              if (!m) {
                const canTake = !!mine && (i === 0 ? isHost : r.seatMode === "free" || canModerate);
                return (
                  <Pressable key={i} disabled={!canTake} onPress={() => call("seat", { action: "take", seat: i })} accessibilityRole="button" accessibilityLabel={i === 0 ? t("rooms.hostSeat") : t("rooms.emptySeat")}
                    style={{ width: seatW, alignItems: "center", gap: 4, opacity: canTake ? 1 : 0.6 }}>
                    <View style={{ width: 56, height: 56, borderRadius: 28, borderWidth: 1.5, borderStyle: "dashed", borderColor: C.borderStrong, alignItems: "center", justifyContent: "center", backgroundColor: C.surface2 }}>
                      <Icon name={i === 0 ? "crown" : "plus"} size={20} color={i === 0 ? C.gold : C.faint} />
                    </View>
                    <Txt variant="faint" numberOfLines={1} style={{ textAlign: "center" }}>{i === 0 ? t("rooms.hostSeat") : t("rooms.emptySeat")}</Txt>
                  </Pressable>
                );
              }
              const ms = micState(m);
              const talking = ms === "on" && !!peerOf.get(m.id)?.speaking;
              return (
                <Pressable key={i} onPress={() => m.id !== myId && setMenu(m)} accessibilityRole="button" accessibilityLabel={`${m.displayName}${talking ? ` · ${t("rooms.speaking")}` : ""}`} style={{ width: seatW, alignItems: "center", gap: 2 }}>
                  <View style={[{ borderRadius: 32, padding: 2.5, borderWidth: 2, borderColor: talking ? C.success : "transparent" }, talking && glow(C.success, 12, 0.7)]}>
                    <Avatar uri={m.avatarUrl} name={m.displayName} size={52} />
                    <View style={{ position: "absolute", bottom: -2, end: -2, width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: ms === "mod" ? C.danger : ms === "on" ? C.success : C.surface3, borderWidth: 2, borderColor: C.surface }}>
                      <Icon name={ms === "on" ? "mic" : "mic-off"} size={12} color="#fff" />
                    </View>
                  </View>
                  <Row gap={0.25} style={{ maxWidth: seatW }}>
                    {m.role === "host" && <Icon name="crown" size={12} color={C.gold} />}
                    <Txt variant="small" numberOfLines={1} style={{ flexShrink: 1, textAlign: "center" }}>{m.displayName}</Txt>
                  </Row>
                  <Txt variant="faint" numberOfLines={1} style={{ textAlign: "center", color: ms === "mod" ? C.danger : C.faint }}>{ms === "mod" ? t("rooms.mutedTag") : m.role !== "member" ? t(`rooms.roles.${m.role}`) : " "}</Txt>
                </Pressable>
              );
            })}
          </View>
          <View pointerEvents="none" style={{ position: "absolute", start: 0, end: 0, bottom: 0, top: 0 }}>
            {floats.map((f) => <FloatingEmoji key={f.k} emoji={f.emoji} x={f.x} onDone={() => setFloats((x) => x.filter((y) => y.k !== f.k))} />)}
          </View>
        </Card>

        {giftFeed.length > 0 && (
          <View style={{ gap: S(0.75) }} accessibilityLiveRegion="polite">
            {giftFeed.map((g) => (
              <Row key={g.id} gap={1} style={{ alignSelf: "flex-start", paddingHorizontal: S(1.25), paddingVertical: S(0.5), borderRadius: R.pill, backgroundColor: hexA(C.gold, 0.14), borderWidth: 1, borderColor: hexA(C.gold, 0.4) }}>
                <Image source={{ uri: giftIcon(g.icon) }} style={{ width: 20, height: 20 }} contentFit="contain" />
                <Txt variant="small" numberOfLines={1} style={{ flexShrink: 1 }}>{g.text}</Txt>
              </Row>
            ))}
          </View>
        )}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: S(0.75) }}>
          {REACTIONS.map((e) => (
            <Pressable key={e} onPress={() => call("react", { emoji: e })} accessibilityRole="button" accessibilityLabel={e}
              style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? C.surface3 : C.surface2, borderWidth: 1, borderColor: C.border })}>
              <Txt style={{ fontSize: 20, lineHeight: 26, textAlign: "center" }}>{e}</Txt>
            </Pressable>
          ))}
        </ScrollView>

        {snap.games.length > 0 && (
          <Card style={{ gap: S(1) }}>
            <Txt variant="bold">{t("rooms.games")}</Txt>
            {snap.games.map((g) => (
              <Row key={g.id} gap={1}>
                <View style={{ flex: 1 }}>
                  <Txt variant="small" numberOfLines={1}><Txt variant="bold">{t(`games.names.${g.game}`)}</Txt> · {t("rooms.vs", { a: g.players[0]?.displayName ?? "", b: g.players[1]?.displayName ?? "" })}</Txt>
                  <Txt variant="faint">{t(`games.status.${g.status}`)}</Txt>
                </View>
                <Button small kind="secondary" title={g.players.some((p) => p.id === myId) ? t("rooms.play") : t("rooms.watch")} onPress={() => setWatching(g.id)} />
              </Row>
            ))}
          </Card>
        )}

        <Card style={{ gap: S(1.25) }}>
          <Txt variant="bold">{t("rooms.audience")} · {audience.length}</Txt>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: S(1) }}>
            {audience.map((m) => (
              <Pressable key={m.id} onPress={() => m.id !== myId && setMenu(m)} accessibilityRole="button" accessibilityLabel={m.displayName} style={{ width: seatW, alignItems: "center", gap: 2 }}>
                <View>
                  <Avatar uri={m.avatarUrl} name={m.displayName} size={44} />
                  {m.handRaisedAt && <View style={{ position: "absolute", top: -4, end: -6, width: 22, height: 22, borderRadius: 11, backgroundColor: C.gold, alignItems: "center", justifyContent: "center" }}><Icon name="hand" size={13} color="#2A1A00" /></View>}
                </View>
                <Txt variant="faint" numberOfLines={1} style={{ textAlign: "center", maxWidth: seatW }}>{m.displayName}</Txt>
                {m.role === "moderator" && <Txt variant="faint" style={{ color: C.violet }}>{t("rooms.roles.moderator")}</Txt>}
                {canModerate && m.handRaisedAt && <Button small title={t("rooms.bringUp")} onPress={() => call("stage", { userId: m.id, action: "invite" })} />}
              </Pressable>
            ))}
          </View>
        </Card>
      </ScrollView>

      {/* شريط التحكم السفلي */}
      <Row gap={1} style={{ paddingHorizontal: S(2), paddingTop: S(1), paddingBottom: ins.bottom + S(1), borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.bgElevated, justifyContent: "center", flexWrap: "wrap" }}>
        {onStage ? <>
          <Button small kind={voice.micOn ? "primary" : "secondary"} icon={voice.micOn ? "mic" : "mic-off"}
            title={mine?.mutedByMod ? t("rooms.youWereMuted") : voice.micOn ? t("rooms.micOn") : t("rooms.micOff")}
            disabled={!!mine?.mutedByMod || !voice.canPublish || voice.state !== "connected"} onPress={toggleMic} accessibilityState={{ selected: voice.micOn }} />
          <Button small kind="secondary" title={t("rooms.leaveStage")} onPress={async () => { await voice.setMic(false); await call("seat", { action: "leave" }); }} />
        </> : mine ? (r.seatMode === "free"
          ? <Button small title={t("rooms.takeSeat")} icon="mic" onPress={() => call("seat", { action: "take" })} />
          : <Button small kind={mine.handRaisedAt ? "primary" : "secondary"} icon="hand" title={mine.handRaisedAt ? t("rooms.lowerHand") : t("rooms.raiseHand")} onPress={() => call("hand", { raised: !mine.handRaisedAt })} />) : null}
        {mine && <Button small kind="ghost" icon="game" title={t("rooms.startGame")} onPress={() => setSheet("game")} />}
        <IconButton name="logout" label={t("rooms.leave")} color={C.danger} onPress={leave} />
      </Row>

      <ActionSheet visible={roomMenu} onClose={() => setRoomMenu(false)} title={r.title} actions={roomActions} />
      {menu && <MemberActions m={menu} hostId={r.hostId} myRole={me?.isAdmin ? "admin" : mine?.role ?? "member"} onClose={() => setMenu(null)} call={call} onGift={() => { setGiftTo(menu); setMenu(null); }} />}
      {sheet === "invite" && <InviteSheet roomId={id} onClose={() => setSheet(null)} />}
      {sheet === "settings" && <RoomForm room={r} onClose={() => setSheet(null)} onDone={() => { setSheet(null); toast(t("rooms.saved")); }} onBanned={() => setSheet("banned")} />}
      {sheet === "banned" && <BannedSheet roomId={id} onClose={() => setSheet(null)} />}
      {sheet === "game" && <GameSheet roomId={id} others={members.filter((m) => m.id !== myId)} onClose={() => setSheet(null)} onStarted={(sid) => { setSheet(null); setWatching(sid); }} />}
      {watching && <Sheet title={t("rooms.games")} onClose={() => setWatching(null)}><GamePanel id={watching} /></Sheet>}
      {giftTo && <GiftPicker receiverId={giftTo.id} voiceRoomId={id} onClose={() => setGiftTo(null)} />}
    </Screen>
  );
}

/** إيموجي يطفو للأعلى ثم يختفي (تفاعلات الغرفة لحظياً لكل الحاضرين) */
function FloatingEmoji({ emoji, x, onDone }: { emoji: string; x: number; onDone: () => void }) {
  return <FloatUp distance={170} duration={2400} style={{ bottom: 8, left: `${x}%` }} onDone={onDone}><Text style={{ fontSize: 28 }}>{emoji}</Text></FloatUp>;
}

/** إجراءات عضو حسب الرتبة: الخادم يفرض نفس القواعد (لا إجراء على رتبة مساوية أو أعلى) */
function MemberActions({ m, hostId, myRole, onClose, call, onGift }: { m: Member; hostId: string; myRole: string; onClose: () => void; call: (path: string, body?: object, ok?: string) => Promise<boolean>; onGift: () => void }) {
  const { t } = useI18n();
  const rank = (x: string) => (x === "admin" ? 4 : x === "host" ? 3 : x === "moderator" ? 2 : 1);
  const mine = rank(myRole), theirs = rank(m.role);
  const isMod = mine >= 2, outranks = mine > theirs;
  const ban = async () => { if (await confirmAction(t("rooms.ban"), m.displayName, t("rooms.ban"), t("common.cancel"))) call("kick", { userId: m.id, ban: true }); };
  const actions: SheetAction[] = [
    { label: t("nav.profile"), icon: "user", onPress: () => router.push(`/u/${m.username}`) },
    ...(m.seat !== null || m.id === hostId ? [{ label: t("rooms.gift"), icon: "gift", onPress: onGift }] : []),
    ...(isMod && m.seat === null ? [{ label: t("rooms.bringUp"), icon: "mic", onPress: () => { call("stage", { userId: m.id, action: "invite" }); } }] : []),
    ...(isMod && m.seat !== null && outranks ? [{ label: t("rooms.moveDown"), icon: "users", onPress: () => { call("stage", { userId: m.id, action: "remove" }); } }] : []),
    ...(isMod && outranks ? [{ label: m.mutedByMod ? t("rooms.unmute") : t("rooms.mute"), icon: m.mutedByMod ? "mic" : "mic-off", onPress: () => { call("mute", { userId: m.id, muted: !m.mutedByMod }); } }] : []),
    ...(mine >= 3 && m.role !== "host" ? [{ label: m.role === "moderator" ? t("rooms.removeMod") : t("rooms.makeMod"), icon: "shield", onPress: () => { call("role", { userId: m.id, role: m.role === "moderator" ? "member" : "moderator" }); } }] : []),
    ...(isMod && outranks ? [
      { label: t("rooms.kick"), icon: "logout", destructive: true, onPress: () => { call("kick", { userId: m.id, ban: false }); } },
      { label: t("rooms.ban"), icon: "block", destructive: true, onPress: ban },
    ] : []),
  ];
  return <ActionSheet visible onClose={onClose} title={`${m.displayName} · ${t(`rooms.roles.${m.role}`)}`} actions={actions} />;
}

function InviteSheet({ roomId, onClose }: { roomId: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<UserCard[]>([]);
  const [sent, setSent] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (q.trim().length < 2) { setItems([]); return; }
    const c = new AbortController();
    const h = setTimeout(() => api<{ items: UserCard[] }>("/search/users", { query: { q: q.trim(), limit: 8 }, signal: c.signal }).then((r) => setItems(r.items), () => {}), 250);
    return () => { clearTimeout(h); c.abort(); };
  }, [q]);
  const invite = async (u: UserCard) => {
    try { await api(`/rooms/${roomId}/invite`, { body: { userId: u.id } }); setSent((s) => new Set(s).add(u.id)); toast(t("rooms.inviteSent")); }
    catch (x) { toast(errorText(x, t)); }
  };
  return (
    <Sheet title={t("rooms.inviteFriend")} onClose={onClose}>
      <Field label={t("rooms.inviteUser")} value={q} onChangeText={setQ} autoCapitalize="none" autoFocus icon="search" />
      {items.map((u) => (
        <Row key={u.id} gap={1.25}>
          <Avatar uri={u.avatarUrl} name={u.displayName} size={40} />
          <View style={{ flex: 1 }}><Txt variant="bold" numberOfLines={1}>{u.displayName}</Txt><Txt variant="faint">@{u.username}</Txt></View>
          <Button small title={sent.has(u.id) ? "✓" : t("rooms.inviteFriend")} disabled={sent.has(u.id)} onPress={() => invite(u)} />
        </Row>
      ))}
    </Sheet>
  );
}

function BannedSheet({ roomId, onClose }: { roomId: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: UserCard[] }>(`/rooms/${roomId}/banned`), [roomId]);
  const unban = (u: UserCard) => api(`/rooms/${roomId}/unban`, { body: { userId: u.id } }).then(s.reload, (x) => toast(errorText(x, t)));
  return (
    <Sheet title={t("rooms.banned")} onClose={onClose}>
      {s.error ? <ErrorState error={s.error} onRetry={s.reload} /> : s.loading && !s.data ? <Loading /> : (s.data?.items.length ?? 0) === 0 ? <Txt variant="muted">{t("rooms.noBanned")}</Txt> : s.data!.items.map((u) => (
        <Row key={u.id} gap={1.25}>
          <Avatar uri={u.avatarUrl} name={u.displayName} size={40} />
          <View style={{ flex: 1 }}><Txt variant="bold" numberOfLines={1}>{u.displayName}</Txt><Txt variant="faint">@{u.username}</Txt></View>
          <Button small kind="secondary" title={t("rooms.unban")} onPress={() => unban(u)} />
        </Row>
      ))}
    </Sheet>
  );
}

function GameSheet({ roomId, others, onClose, onStarted }: { roomId: string; others: Member[]; onClose: () => void; onStarted: (sessionId: string) => void }) {
  const { t } = useI18n();
  const [game, setGame] = useState("chess");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const start = async (opponentId: string) => {
    setBusy(true); setErr(null);
    try { const r = await api<{ session: { id: string } }>(`/rooms/${roomId}/games`, { body: { slug: game, opponentId } }); onStarted(r.session.id); }
    catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  return (
    <Sheet title={t("rooms.startGame")} onClose={onClose}>
      <Txt variant="label">{t("rooms.chooseGame")}</Txt>
      <Row gap={0.75} style={{ flexWrap: "wrap" }}>{ROOM_GAMES.map((g) => <Chip key={g} label={t(`games.names.${g}`)} active={game === g} onPress={() => setGame(g)} />)}</Row>
      <Txt variant="label">{t("rooms.chooseOpponent")}</Txt>
      {err && <Notice text={err} />}
      {others.length === 0 ? <Txt variant="muted">{t("rooms.noOpponents")}</Txt> : others.map((m) => (
        <Row key={m.id} gap={1.25}>
          <Avatar uri={m.avatarUrl} name={m.displayName} size={40} />
          <Txt variant="bold" numberOfLines={1} style={{ flex: 1 }}>{m.displayName}</Txt>
          <Button small title={t("games.challenge")} disabled={busy} onPress={() => start(m.id)} />
        </Row>
      ))}
    </Sheet>
  );
}

