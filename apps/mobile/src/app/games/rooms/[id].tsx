/**
 * غرفة اللعب الدائمة في التطبيق (نفس صفحة الويب): المباراة الجارية أو الانتظار، الطابور، الأعضاء والمشاهدون،
 * الدردشة والرموز والهدايا، الصوت مع طلبات الميكروفون، وأدوات المالك والمشرفين. كل ما يتغير يصل لحظياً
 * عبر قناة الغرفة، ويُعاد الاشتراك وقراءة الحالة بعد عودة الاتصال (ومنها العودة من الخلفية).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Pressable, ScrollView, Text, View, type ScrollViewInstance } from "react-native";
import { Image } from "expo-image";
import * as Clipboard from "expo-clipboard";
import { router, useLocalSearchParams } from "expo-router";
import { timeAgo } from "@whsto/i18n";
import { api, ApiError } from "../../../lib/api";
import { useAuth } from "../../../lib/auth";
import { confirmAction } from "../../../lib/confirm";
import { WEB_URL } from "../../../lib/config";
import { errorText } from "../../../lib/errors";
import { useI18n } from "../../../lib/i18n";
import { getSocket, holdSocket } from "../../../lib/realtime";
import { useAsync } from "../../../lib/useAsync";
import { useRtc } from "../../../lib/useRtc";
import { MOD_PERMS, loadGames, useLocalized, useNow, type Card as UserCard, type MatchView, type ModPerm, type RoomFor, type RoomMember, type RoomMessage, type RoomSettings, type RoomSnapshot } from "../../../lib/games";
import { C, F, FONT, R, S } from "../../../lib/theme";
import { ActionSheet, Avatar, Button, Card, Chip, Empty, ErrorState, Field, Header, IconButton, Loading, Notice, Row, Screen, Sheet, Txt, useToast, type SheetAction } from "../../../components/ui";
import { Icon } from "../../../components/Icon";
import { GiftPicker, giftIcon, type Gift } from "../../../components/Gifts";
import { ActionBar, MatchBoard, useMatch } from "../../../components/games/MatchBoard";
import { Pill } from "../../../components/games/Pill";
import { Choice, Countdown, JoinByCode, PeoplePicker, RoomSettingsFields, Toggle } from "../../../components/games/RoomBits";

type Ctx = {
  data: RoomFor; uid: string; can: (p: ModPerm) => boolean; isOwner: boolean; isMember: boolean;
  names: Map<string, string>; setData: (d: RoomFor) => void; reload: () => void;
  /** طلب على مسار الغرفة مع عرض الخطأ؛ يعيد النتيجة أو null */
  call: <T = unknown>(path: string, o?: { body?: unknown; method?: string }) => Promise<T | null>;
};
type Tab = "queue" | "chat" | "members" | "spectators" | "results";
const EMOJIS = ["👏", "🔥", "😂", "😮", "❤️", "👍", "🎉", "😢"];
const QUICK = ["gg", "nice", "wow", "hurry", "thanks", "oops", "again", "good_luck", "well_played", "brb"] as const;
const toRooms = () => router.replace({ pathname: "/games", params: { tab: "rooms" } });

export default function GameRoomScreen() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const { t } = useI18n();
  const L = useLocalized();
  const { user } = useAuth();
  const toast = useToast();
  const s = useAsync(() => api<RoomFor>(`/game-rooms/${id}`), [id]);
  const [closed, setClosed] = useState(false);
  const [subErr, setSubErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("queue");
  const [modal, setModal] = useState<null | "settings" | "invite" | "leave">(null);
  const [menu, setMenu] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const data = s.data;
  const uid = user?.id ?? "";
  const isMember = data?.me.state === "member";
  const perms = data?.me.perms ?? [];
  const back = () => (router.canGoBack() ? router.back() : toRooms());

  // قناة الغرفة: الاشتراك (حضور + تحديثات) وإعادته بعد عودة الاتصال أو تغيّر العضوية
  useEffect(() => {
    const so = getSocket();
    if (!so || !data || closed) return;
    const sub = () => so.emit("game:subscribe", { roomId: id }, (r: { ok: boolean; error?: string }) => setSubErr(r?.ok ? null : r?.error ?? "error"));
    sub();
    const mine = (p: { roomId?: string }) => p?.roomId === id;
    const onUpdate = (snap: RoomSnapshot) => { if (snap.id === id) s.setData((p) => (p ? { ...p, room: snap } : p)); };
    const onMe = (p: { roomId: string }) => { if (mine(p)) s.reload(); };
    const onTurn = (p: { roomId: string }) => { if (mine(p)) toast(t("gr.yourTurnSoon")); };
    const onKicked = (p: { roomId: string; reason: string }) => { if (mine(p) && p.reason !== "left") { toast(p.reason === "banned" ? t("gr.banned") : t("gr.kicked")); toRooms(); } };
    const onClosed = (p: { roomId: string }) => { if (mine(p)) setClosed(true); };
    const again = () => { sub(); s.reload(); };
    so.on("groom:update", onUpdate);
    so.on("groom:me", onMe);
    so.on("groom:requests", onMe);
    so.on("groom:partner", onMe);
    so.on("groom:turn", onTurn);
    so.on("groom:kicked", onKicked);
    so.on("groom:closed", onClosed);
    so.on("connect", again);
    return () => {
      so.off("groom:update", onUpdate); so.off("groom:me", onMe); so.off("groom:requests", onMe); so.off("groom:partner", onMe);
      so.off("groom:turn", onTurn); so.off("groom:kicked", onKicked); so.off("groom:closed", onClosed); so.off("connect", again);
      so.emit("game:unsubscribe", { roomId: id });
    };
  }, [id, !!data, isMember, closed]); // eslint-disable-line react-hooks/exhaustive-deps

  const names = useMemo(() => {
    const m = new Map<string, string>();
    for (const x of data?.room.members ?? []) m.set(x.id, x.displayName);
    for (const x of data?.room.spectators ?? []) if (x.displayName) m.set(x.id, x.displayName);
    for (const q of data?.room.queue ?? []) { if (q.user) m.set(q.user.id, q.user.displayName); if (q.partner) m.set(q.partner.id, q.partner.displayName); }
    return m;
  }, [data?.room]);

  const call = useCallback(async <T,>(path: string, o: { body?: unknown; method?: string } = {}): Promise<T | null> => {
    try { return await api<T>(`/game-rooms/${id}${path}`, { body: o.body ?? (o.method ? undefined : {}), method: o.method }); }
    catch (e) { toast(errorText(e, t)); return null; }
  }, [id, t, toast]);

  if (s.loading && !data) return <Screen><Header title={t("gr.rooms")} onBack={back} /><Loading /></Screen>;
  if (s.error || !data) {
    const code = s.error instanceof ApiError ? s.error.code : "";
    return (
      <Screen>
        <Header title={t("gr.rooms")} onBack={back} />
        <ScrollView contentContainerStyle={{ padding: S(2), gap: S(2) }} keyboardShouldPersistTaps="handled">
          <ErrorState error={s.error} onRetry={s.reload} />
          {(code === "private_room" || code === "forbidden") && <Card><JoinByCode /></Card>}
        </ScrollView>
      </Screen>
    );
  }
  if (closed) return <Screen><Header title={data.room.title} onBack={back} /><Empty icon="lock" title={t("gr.closed")} action={<Button title={t("common.back")} kind="secondary" onPress={toRooms} />} /></Screen>;

  const ctx: Ctx = { data, uid, can: (p) => perms.includes(p), isOwner: data.room.ownerId === uid, isMember, names, setData: (d) => s.setData(d), reload: s.reload, call };
  const { room, me } = data;
  const pendingCount = data.requests.length + room.members.filter((m) => m.mic === "requested").length;
  const report = async () => { try { await api("/reports", { body: { targetType: "game_room", targetId: room.id, reason: "other" } }); toast(t("gr.reported")); } catch (e) { toast(errorText(e, t)); } };
  const lock = async () => { await call("/lock", { body: { locked: room.status !== "locked" } }); };
  const closeRoom = async () => { if (await confirmAction(t("gr.close"), t("gr.closeConfirm"), t("gr.close"), t("common.cancel"))) await call("/close"); };
  const actions: SheetAction[] = [
    ...(ctx.can("requests") ? [{ label: t("gr.invite"), icon: "plus", onPress: () => setModal("invite") }] : []),
    ...(ctx.can("manage") ? [{ label: t("gr.settings"), icon: "settings", onPress: () => setModal("settings") }, { label: room.status === "locked" ? t("gr.unlock") : t("gr.lock"), icon: "lock", onPress: lock }] : []),
    ...(isMember ? [{ label: t("gr.leave"), icon: "logout", onPress: () => setModal("leave") }] : []),
    ...(ctx.isOwner ? [{ label: t("gr.close"), icon: "x", destructive: true, onPress: closeRoom }] : [{ label: t("gr.reportRoom"), icon: "flag", destructive: true, onPress: report }]),
  ];
  const tabs: [Tab, string][] = [
    ["queue", `${t("gr.queue")} (${room.queue.length})`], ["chat", t("gr.chat")],
    ["members", `${t("gr.members")}${pendingCount && (ctx.can("requests") || ctx.can("mic")) ? ` •${pendingCount}` : ""}`],
    ["spectators", `${t("gr.spectators")} (${room.spectatorCount})`], ["results", t("gr.results")],
  ];
  return (
    <Screen>
      <Header title={room.title} sub={`${room.gameName ? L(room.gameName) : t(`games.names.${room.game}`)} · ${t(`gr.modes.${room.settings.mode}`)}`} onBack={back}
        right={<IconButton name="more" label={t("gr.manage")} onPress={() => setMenu(true)} />} />
      <ScrollView ref={scroll} contentContainerStyle={{ padding: S(2), gap: S(1.5), paddingBottom: S(8) }} keyboardShouldPersistTaps="handled">
        <RoomInfo ctx={ctx} />
        {subErr && subErr !== "members_only" && <Notice text={errorText(new ApiError(403, subErr, subErr), t)} />}
        <JoinBanner ctx={ctx} />
        <PartnerBanner ctx={ctx} />
        <MatchArea ctx={ctx} />
        {room.settings.effects && <EffectsBar ctx={ctx} />}
        <VoiceBar ctx={ctx} />
        <Row gap={0.75} style={{ flexWrap: "wrap" }}>{tabs.map(([k, l]) => <Chip key={k} label={l} active={tab === k} onPress={() => setTab(k)} />)}</Row>
        {tab === "queue" && <QueuePanel ctx={ctx} />}
        {tab === "chat" && <ChatPanel ctx={ctx} onFocusInput={() => setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 350)} />}
        {tab === "members" && <MembersPanel ctx={ctx} onInvite={() => setModal("invite")} />}
        {tab === "spectators" && <SpectatorsPanel ctx={ctx} />}
        {tab === "results" && <ResultsPanel ctx={ctx} />}
        {me.state === "banned" && <Notice text={t("gr.banned")} />}
      </ScrollView>
      <ActionSheet visible={menu} onClose={() => setMenu(false)} title={room.title} actions={actions} />
      {modal === "settings" && <SettingsSheet ctx={ctx} onClose={() => setModal(null)} />}
      {modal === "invite" && <InviteSheet ctx={ctx} onClose={() => setModal(null)} />}
      {modal === "leave" && <LeaveSheet ctx={ctx} onClose={() => setModal(null)} onLeft={toRooms} />}
    </Screen>
  );
}

/** معلومات الغرفة: الخصوصية والقفل والأعداد والمالك، والرمز لمن يحق له رؤيته */
function RoomInfo({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const toast = useToast();
  const { room, code } = ctx.data;
  const copy = async (text: string) => { try { await Clipboard.setStringAsync(text); toast(t("common.copied")); } catch { toast(text); } };
  const rotate = async () => {
    if (!(await confirmAction(t("gr.rotateCode"), t("gr.rotateConfirm"), t("gr.rotateCode"), t("common.cancel")))) return;
    const r = await ctx.call<{ code: string }>("/code/rotate");
    if (r) ctx.setData({ ...ctx.data, code: r.code });
  };
  const acting = room.actingManagerId && room.actingManagerId !== room.ownerId ? ctx.names.get(room.actingManagerId) : null;
  return (
    <Card style={{ gap: S(1) }}>
      <Row gap={0.5} style={{ flexWrap: "wrap" }}>
        <Pill tone={room.isPublic ? "blue" : "default"} icon={room.isPublic ? "globe" : "lock"} text={room.isPublic ? t("gr.public") : t("gr.private")} />
        {room.status === "locked" && <Pill tone="gold" text={t("gr.locked")} />}
        <Pill text={t("gr.membersN", { n: room.members.length })} />
        <Pill text={t("gr.spectatorsN", { n: room.spectatorCount })} />
        <Pill text={t("gr.matchesPlayed", { n: room.matchesPlayed })} />
        {acting && <Pill tone="gold" text={`${t("gr.actingManager")}: ${acting}`} />}
      </Row>
      <Row gap={0.75}><Avatar uri={room.owner?.avatarUrl} name={room.owner?.displayName} size={20} /><Txt variant="faint">{room.owner?.displayName} · {t("gr.owner")}</Txt></Row>
      {code && (
        <Row gap={1} style={{ flexWrap: "wrap" }}>
          <Txt variant="muted">{t("gr.code")}:</Txt>
          <Txt variant="bold" selectable style={{ letterSpacing: 3, writingDirection: "ltr" }}>{code}</Txt>
          <Button small kind="ghost" icon="link" title={t("gr.copyCode")} onPress={() => copy(code)} />
          <Button small kind="ghost" title={t("gr.copyLink")} onPress={() => copy(`${WEB_URL}/games/rooms/${room.id}`)} />
          {ctx.isOwner && <Button small kind="ghost" title={t("gr.rotateCode")} onPress={rotate} />}
        </Row>
      )}
    </Card>
  );
}

/** لغير الأعضاء: الانضمام أو طلبه، أو قبول الدعوة */
function JoinBanner({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const { me, room } = ctx.data;
  const [busy, setBusy] = useState(false);
  if (me.state === "member" || me.state === "banned") return null;
  const join = async () => { setBusy(true); const r = await ctx.call<RoomFor>("/join"); if (r) ctx.setData(r); setBusy(false); };
  const respond = async (accept: boolean) => { setBusy(true); const r = await ctx.call<RoomFor | { ok: true }>("/invite/respond", { body: { accept } }); if (r && "room" in r) ctx.setData(r); else ctx.reload(); setBusy(false); };
  if (me.state === "invited") return (
    <ActionBar tone="success" text={t("gr.invitedYou")}>
      <Button small title={t("gr.acceptInvite")} disabled={busy} onPress={() => respond(true)} />
      <Button small kind="ghost" title={t("gr.decline")} disabled={busy} onPress={() => respond(false)} />
    </ActionBar>
  );
  if (me.state === "requested") return <Notice kind="info" text={t("gr.requested")} />;
  const policy = room.settings.joinPolicy;
  return (
    <ActionBar text={`${t("gr.notMember")}${policy === "invite" ? ` · ${t("gr.inviteOnly")}` : ""}`}>
      {policy !== "invite" && room.status === "open" ? <Button small title={policy === "open" ? t("gr.join") : t("gr.requestJoin")} loading={busy} onPress={join} /> : null}
    </ActionBar>
  );
}

function PartnerBanner({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const from = ctx.data.me.partnerRequestFrom;
  if (!from) return null;
  const answer = async (accept: boolean) => { const r = await ctx.call<RoomFor>("/queue/partner", { body: { accept } }); if (r) ctx.setData(r); };
  return (
    <ActionBar tone="success" text={t("gr.partnerRequest", { name: ctx.names.get(from) ?? "" })}>
      <Button small title={t("gr.accept")} onPress={() => answer(true)} />
      <Button small kind="ghost" title={t("gr.decline")} onPress={() => answer(false)} />
    </ActionBar>
  );
}

/** المباراة الجارية (أو آخر مباراة حتى تبدأ التالية) مع أدوات الإيقاف والبديل */
function MatchArea({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const { room } = ctx.data;
  const live = room.match && (room.match.status === "playing" || room.match.status === "waiting") ? room.match : null;
  // تبقى آخر مباراة ظاهرة بنتيجتها حتى تبدأ التالية
  const [shown, setShown] = useState<string | null>(live?.id ?? null);
  if (live?.id && live.id !== shown) setShown(live.id);
  const participant = !!live && live.players.some((p) => p.id === ctx.uid || p.controllerId === ctx.uid);
  const hidden = !!live && live.state === null && !participant;
  const m = useMatch(hidden ? null : shown, { roomId: room.id, initial: live });
  const [subFor, setSubFor] = useState<number | null>(null);
  const v = m.view;
  const start = async () => { await ctx.call<{ sessionId: string }>("/start"); };
  const pause = async () => { await ctx.call(v?.pausedAt ? "/resume" : "/pause"); };
  const away = live && v && v.status === "playing" ? v.players.filter((p) => !p.online && !p.controllerId) : [];
  const nextNames = room.nextUp.map((u) => (u === ctx.uid ? t("gr.you") : ctx.names.get(u) ?? "…"));
  return (
    <Card style={{ gap: S(1.5) }}>
      <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={1}>
        <Txt variant="bold">{live ? t("gr.liveMatch") : t("gr.noMatch")}</Txt>
        <Row gap={1}>
          {live && v?.status === "playing" && ctx.can("manage") && <Button small kind="secondary" title={v.pausedAt ? t("gr.resume") : t("gr.pause")} onPress={pause} />}
          {!live && ctx.can("queue") && <Button small icon="play" title={t("gr.start")} onPress={start} />}
        </Row>
      </Row>
      {!live && (
        <View style={{ gap: 4 }}>
          {room.nextStartAt ? <Row gap={0.75}><Icon name="clock" size={16} color={C.text} /><Countdown at={room.nextStartAt} label={(sec) => t("gr.startsIn", { s: sec })} /></Row> : null}
          <Txt variant="muted">{nextNames.length > 0 ? `${t("gr.next")}: ${nextNames.join("، ")}` : t("gr.queueEmpty")}</Txt>
        </View>
      )}
      {hidden ? <Notice kind="info" text={t("gr.boardHidden")} /> : shown ? <MatchBoard m={m} names={ctx.names} /> : null}
      {away && away.length > 0 && ctx.can("manage") && (
        <Row gap={1} style={{ flexWrap: "wrap" }}>
          {away.map((p) => <Button key={p.seat} small kind="secondary" title={`${t("gr.substitute")} · ${p.displayName}`} onPress={() => setSubFor(p.seat)} />)}
        </Row>
      )}
      {subFor !== null && v && <SubstituteSheet ctx={ctx} seat={subFor} v={v} onClose={() => setSubFor(null)} />}
    </Card>
  );
}

function SubstituteSheet({ ctx, seat, v, onClose }: { ctx: Ctx; seat: number; v: MatchView; onClose: () => void }) {
  const { t } = useI18n();
  const playing = new Set(v.players.flatMap((p) => [p.id, p.controllerId ?? p.id]));
  const present = ctx.data.room.spectators.filter((x) => !playing.has(x.id) && x.displayName);
  const pick = async (userId: string) => { if (await ctx.call("/substitute", { body: { seat, userId } })) onClose(); };
  return (
    <Sheet title={t("gr.chooseSubstitute")} onClose={onClose}>
      {present.length === 0 ? <Empty icon="users" title={t("gr.noSubstitutes")} /> : present.map((x) => (
        <Pressable key={x.id} accessibilityRole="button" accessibilityLabel={x.displayName} onPress={() => pick(x.id)}>
          <Card style={{ flexDirection: "row", alignItems: "center", gap: S(1.5) }}>
            <Avatar uri={x.avatarUrl} name={x.displayName} size={32} />
            <Txt variant="bold" style={{ flex: 1 }}>{x.displayName}</Txt>
            <Pill text={x.member ? t("gr.member") : t("gr.guest")} />
          </Card>
        </Pressable>
      ))}
    </Sheet>
  );
}

type Floating = { key: number; emoji?: string; icon?: string; x: number; label?: string };
function Floater({ item }: { item: Floating }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => { Animated.timing(v, { toValue: 1, duration: 2400, easing: Easing.out(Easing.quad), useNativeDriver: true }).start(); }, [v]);
  return (
    <Animated.View pointerEvents="none" testID="float-item"
      style={{ position: "absolute", bottom: 44, left: `${item.x}%`, alignItems: "center", opacity: v.interpolate({ inputRange: [0, 0.75, 1], outputRange: [1, 1, 0] }),
        transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -190] }) }, { scale: v.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0.6, 1.2, 1] }) }] }}>
      {item.emoji ? <Text style={{ fontSize: 34 }}>{item.emoji}</Text> : <Image source={{ uri: giftIcon(item.icon) }} style={{ width: 48, height: 48 }} contentFit="contain" />}
      {item.label ? <Text style={{ color: C.text, fontFamily: FONT.semibold, fontSize: F.xs }}>{item.label}</Text> : null}
    </Animated.View>
  );
}

/** رموز عائمة فوق اللوحة (تصل لكل الحاضرين ولا تُخزن) والهدايا المتحركة */
function EffectsBar({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<Floating[]>([]);
  useEffect(() => {
    const so = getSocket();
    const timers: ReturnType<typeof setTimeout>[] = [];
    const add = (it: Omit<Floating, "key" | "x">) => {
      const key = Date.now() + Math.random();
      setItems((x) => [...x.slice(-12), { ...it, key, x: 8 + Math.random() * 76 }]);
      timers.push(setTimeout(() => setItems((x) => x.filter((i) => i.key !== key)), 2600));
    };
    const onEmoji = (p: { emoji: string }) => add({ emoji: p.emoji });
    const onGift = (p: { gift: { iconUrl: string }; quantity: number; sender: UserCard }) => add({ icon: p.gift.iconUrl, label: `${p.sender?.displayName ?? ""} ×${p.quantity}` });
    so?.on("groom:emoji", onEmoji);
    so?.on("groom:gift", onGift);
    return () => { so?.off("groom:emoji", onEmoji); so?.off("groom:gift", onGift); timers.forEach(clearTimeout); };
  }, [ctx.data.room.id]);
  const send = async (emoji: string) => { try { await api(`/game-rooms/${ctx.data.room.id}/emoji`, { body: { emoji } }); } catch (e) { toast(errorText(e, t)); } };
  return (
    <View style={{ zIndex: 5 }}>
      <Card padded={false} style={{ paddingVertical: S(0.75), paddingHorizontal: S(1), overflow: "visible" }}>
        <Row gap={0.25} style={{ flexWrap: "wrap", justifyContent: "center" }}>
          {EMOJIS.map((e) => (
            <Pressable key={e} accessibilityRole="button" accessibilityLabel={e} onPress={() => send(e)} style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? C.surface3 : "transparent" })}>
              <Text style={{ fontSize: 24 }}>{e}</Text>
            </Pressable>
          ))}
        </Row>
      </Card>
      <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 1, overflow: "visible" }}>
        {items.map((i) => <Floater key={i.key} item={i} />)}
      </View>
    </View>
  );
}

/** الصوت داخل الغرفة (LiveKit): الاستماع للجميع، والكلام حسب الإعدادات وموافقة المشرف */
function VoiceBar({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const toast = useToast();
  const { room, me } = ctx.data;
  const [rtc, setRtc] = useState<{ url: string; token: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const voice = useRtc(rtc, { speaker: true });
  const off = room.settings.voice === "off";
  const inVoice = !!rtc;
  if (off && rtc) setRtc(null);
  // أثناء الصوت يبقى الاتصال قائماً إن انتقل التطبيق للخلفية (مثل الغرف الصوتية)
  useEffect(() => (inVoice ? holdSocket() : undefined), [inVoice]);
  if (off) return <Row gap={0.75}><Icon name="mic-off" size={16} color={C.muted} /><Txt variant="muted">{t("gr.voiceOff")}</Txt></Row>;
  const join = async () => {
    setBusy(true);
    const r = await ctx.call<{ rtc: { url: string; token: string }; canSpeak: boolean }>("/voice");
    if (r) setRtc(r.rtc);
    setBusy(false);
  };
  const toggleMic = async () => { if (!(await voice.setMic(!voice.micOn))) toast(t("rtc.micDenied")); };
  const requestMic = async () => { await ctx.call("/mic/request"); ctx.reload(); };
  const connected = voice.state === "connected" || voice.state === "reconnecting";
  const speaking = voice.peers.filter((p) => p.speaking).map((p) => ctx.names.get(p.identity) ?? p.name).filter(Boolean);
  const status = connected ? (voice.canPublish ? (voice.micOn ? t("gr.micGranted") : t("gr.voice")) : t("gr.listening")) : voice.state === "error" ? t("rtc.failed") : t("common.loading");
  return (
    <Card style={{ gap: S(1) }}>
      <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={1}>
        <Row gap={0.75}>
          <Icon name="headphones" size={18} color={C.text} />
          <Txt variant="bold">{t("gr.voice")}</Txt>
          {rtc && <Pill tone={connected ? "success" : voice.state === "error" ? "danger" : "default"} text={status} />}
        </Row>
        <Row gap={1} style={{ flexWrap: "wrap" }}>
          {!rtc ? <Button small icon="headphones" title={t("gr.joinVoice")} loading={busy} onPress={join} /> : <>
            {voice.canPublish
              ? <Button small kind={voice.micOn ? "primary" : "secondary"} icon={voice.micOn ? "mic" : "mic-off"} title={voice.micOn ? t("rooms.mute") : t("rooms.unmute")} onPress={toggleMic} accessibilityState={{ selected: voice.micOn }} />
              : ctx.isMember && room.settings.voice === "approval" && (me.mic === "requested" ? <Pill text={t("gr.micRequested")} /> : <Button small kind="secondary" icon="hand" title={t("gr.requestMic")} onPress={requestMic} />)}
            <Button small kind="ghost" title={t("gr.leaveVoice")} onPress={() => setRtc(null)} />
          </>}
        </Row>
      </Row>
      {connected && speaking.length > 0 && <Txt variant="faint">{speaking.join("، ")} 🔊</Txt>}
    </Card>
  );
}

/** زر صغير بنص (أسهم الترتيب) */
function MiniBtn({ text, label, onPress, disabled }: { text: string; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} hitSlop={4}
      style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? C.surface3 : C.surface2, opacity: disabled ? 0.35 : 1 })}>
      <Text style={{ color: C.text, fontFamily: FONT.bold, fontSize: F.md }}>{text}</Text>
    </Pressable>
  );
}

function QueuePanel({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const { room } = ctx.data;
  const st = room.settings;
  const [choose, setChoose] = useState(false);
  const mine = room.queue.find((q) => q.userId === ctx.uid || q.partnerId === ctx.uid);
  const join = async (partnerId?: string) => { const r = await ctx.call<RoomFor>("/queue", { body: partnerId ? { partnerId } : {} }); if (r) ctx.setData(r); setChoose(false); };
  const leave = async () => { const r = await ctx.call<RoomFor>("/queue", { method: "DELETE" }); if (r) ctx.setData(r); };
  const moveTo = (userId: string, toPos: number) => ctx.call(`/queue/${userId}`, { body: { toPos } });
  const remove = (userId: string) => ctx.call(`/queue/${userId}`, { method: "DELETE" });
  const others = room.members.filter((m) => m.id !== ctx.uid && !room.queue.some((q) => q.userId === m.id || q.partnerId === m.id));
  const canSolo = st.queueJoin !== "pair";
  const canPair = st.allowPartners && st.queueJoin !== "single";
  return (
    <View style={{ gap: S(1) }}>
      {ctx.isMember && (mine ? (
        <Card style={{ gap: S(1) }}>
          <Txt variant="small">{t("gr.inQueue", { n: mine.pos })}{mine.partnerId && !mine.partnerAccepted && mine.userId === ctx.uid ? ` · ${t("gr.partnerPending", { name: mine.partner?.displayName ?? "" })}` : ""}</Txt>
          <Button small kind="ghost" title={t("gr.leaveQueue")} onPress={leave} style={{ alignSelf: "flex-start" }} />
        </Card>
      ) : (
        <Row gap={1} style={{ flexWrap: "wrap" }}>
          {canSolo && <Button small title={t("gr.joinQueue")} onPress={() => join()} />}
          {canPair && <Button small kind="secondary" title={t("gr.joinWithPartner")} onPress={() => setChoose(!choose)} accessibilityState={{ expanded: choose }} />}
        </Row>
      ))}
      {choose && (
        <Card style={{ gap: S(0.5) }}>
          <Txt variant="faint">{t("gr.choosePartner")}</Txt>
          {others.length === 0 ? <Txt variant="muted">—</Txt> : others.map((m) => (
            <Pressable key={m.id} accessibilityRole="button" accessibilityLabel={m.displayName} onPress={() => join(m.id)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: S(1), padding: S(0.75), borderRadius: R.sm, backgroundColor: pressed ? C.surface2 : "transparent" })}>
              <Avatar uri={m.avatarUrl} name={m.displayName} size={28} online={m.online} />
              <Txt variant="small" style={{ flex: 1 }}>{m.displayName}</Txt>
              <Icon name="plus" size={16} color={C.violet} />
            </Pressable>
          ))}
        </Card>
      )}
      {room.queue.length === 0 ? <Txt variant="muted">{t("gr.queueEmpty")}</Txt> : room.queue.map((q, i) => (
        <Card key={q.userId} style={{ flexDirection: "row", alignItems: "center", gap: S(1), borderColor: q.next ? C.success : C.border }}>
          <Txt variant="bold" style={{ width: 22 }}>{q.pos}</Txt>
          <Avatar uri={q.user?.avatarUrl} name={q.user?.displayName} size={28} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Txt variant="small" numberOfLines={1}>{q.user?.displayName}{q.partner ? ` + ${q.partner.displayName}` : ""}{q.partnerId && !q.partnerAccepted ? " …" : ""}</Txt>
            <Row gap={0.5}>
              {q.next && <Pill tone="success" text={t("gr.next")} />}
              {!q.online && <Pill text={t("gr.offline")} />}
            </Row>
          </View>
          {ctx.can("queue") && <Row gap={0.5}>
            <MiniBtn text="↑" label={t("gr.moveUp")} disabled={i === 0} onPress={() => moveTo(q.userId, q.pos - 1)} />
            <MiniBtn text="↓" label={t("gr.moveDown")} disabled={i === room.queue.length - 1} onPress={() => moveTo(q.userId, q.pos + 1)} />
            <MiniBtn text="×" label={t("gr.remove")} onPress={() => remove(q.userId)} />
          </Row>}
        </Card>
      ))}
    </View>
  );
}

function useGiftMap() {
  const s = useAsync(() => api<{ items: Gift[] }>("/gifts"), []);
  return useMemo(() => new Map((s.data?.items ?? []).map((g) => [g.slug, g])), [s.data]);
}

/** زر أيقونة صغير داخل الرسالة (تفاعل، حذف) */
function TinyIcon({ name, label, onPress, color }: { name: string; label: string; onPress: () => void; color?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={6}
      style={({ pressed }) => ({ width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? C.surface3 : "transparent" })}>
      <Icon name={name} size={16} color={color ?? C.muted} />
    </Pressable>
  );
}

function ChatPanel({ ctx, onFocusInput }: { ctx: Ctx; onFocusInput: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const roomId = ctx.data.room.id;
  const [items, setItems] = useState<RoomMessage[]>([]);
  const [state, setState] = useState<{ loading: boolean; error: unknown; more: boolean }>({ loading: true, error: null, more: true });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [giftTo, setGiftTo] = useState<string | null>(null);
  const [pickGift, setPickGift] = useState(false);
  const [reactFor, setReactFor] = useState<string | null>(null);
  const now = useNow(5000);
  const list = useRef<ScrollViewInstance>(null);
  const near = useRef(true);
  const gifts = useGiftMap();
  const games = useAsync(loadGames, []);
  const game = games.data?.items.find((g) => g.slug === ctx.data.room.game);
  const fetchFirst = useCallback(async () => {
    try { const r = await api<{ items: RoomMessage[] }>(`/game-rooms/${roomId}/messages`); near.current = true; setItems(r.items); setState({ loading: false, error: null, more: r.items.length >= 50 }); }
    catch (e) { setState({ loading: false, error: e, more: false }); }
  }, [roomId]);
  const load = () => { setState((x) => ({ ...x, loading: true, error: null })); void fetchFirst(); };
  useEffect(() => { void fetchFirst(); }, [fetchFirst]);
  useEffect(() => {
    const so = getSocket();
    const onMsg = (m: RoomMessage) => { if (m.roomId === roomId) setItems((x) => (x.some((y) => y.id === m.id) ? x : [...x, m])); };
    const onDel = (p: { messageId: string }) => setItems((x) => x.map((m) => (m.id === p.messageId ? { ...m, body: null, deletedAt: new Date().toISOString() } : m)));
    const onReact = (p: { messageId: string; reactions: Record<string, string[]> }) => setItems((x) => x.map((m) => (m.id === p.messageId ? { ...m, reactions: p.reactions } : m)));
    so?.on("groom:message", onMsg);
    so?.on("groom:message_deleted", onDel);
    so?.on("groom:reaction", onReact);
    // بعد انقطاع: تُقرأ الرسائل الأخيرة بهدوء (بلا مؤشر تحميل فوق المحادثة)
    const again = () => { void fetchFirst(); };
    so?.on("connect", again);
    return () => { so?.off("groom:message", onMsg); so?.off("groom:message_deleted", onDel); so?.off("groom:reaction", onReact); so?.off("connect", again); };
  }, [roomId, fetchFirst]);
  const earlier = async () => {
    if (!items.length) return;
    near.current = false;
    try {
      const r = await api<{ items: RoomMessage[] }>(`/game-rooms/${roomId}/messages`, { query: { before: items[0].createdAt } });
      setItems((x) => [...r.items.filter((m) => !x.some((y) => y.id === m.id)), ...x]);
      if (r.items.length < 50) setState((x) => ({ ...x, more: false }));
    } catch (e) { toast(errorText(e, t)); }
  };
  const post = async (kind: "text" | "quick" | "emoji", body: string) => {
    setBusy(true);
    try {
      const r = await api<{ message: RoomMessage }>(`/game-rooms/${roomId}/messages`, { body: { kind, body } });
      near.current = true;
      setItems((x) => (x.some((y) => y.id === r.message.id) ? x : [...x, r.message]));
      return true;
    } catch (e) { toast(errorText(e, t)); return false; }
    finally { setBusy(false); }
  };
  const sendText = async () => { const b = text.trim(); if (!b) return; if (await post("text", b)) setText(""); };
  const react = async (mid: string, emoji: string) => {
    setReactFor(null);
    try { const r = await api<{ reactions: Record<string, string[]> }>(`/game-rooms/${roomId}/messages/${mid}/react`, { body: { emoji } }); setItems((x) => x.map((m) => (m.id === mid ? { ...m, reactions: r.reactions } : m))); }
    catch (e) { toast(errorText(e, t)); }
  };
  const del = async (mid: string) => { if (await confirmAction(t("gr.deleteMsg"), "", t("gr.deleteMsg"), t("common.cancel"))) await ctx.call(`/messages/${mid}`, { method: "DELETE" }); };
  const me = ctx.data.me;
  const muted = !!me.chatMutedUntil && new Date(me.chatMutedUntil).getTime() > now;
  const st = ctx.data.room.settings;
  const giftsOn = st.gifts && game?.features?.gifts !== false;
  const body = (m: RoomMessage) => {
    if (m.deletedAt) return <Txt variant="faint" style={{ fontStyle: "italic" }}>{t("gr.msgDeleted")}</Txt>;
    if (m.kind === "system") return <Txt variant="muted" style={{ fontStyle: "italic" }}>{m.body === "joined" ? t("gr.sys.joined", { name: ctx.names.get(String(m.data.userId)) ?? "…" }) : m.body}</Txt>;
    if (m.kind === "quick") return <View style={{ alignSelf: "flex-start" }}><Pill tone="purple" text={t(`gr.quick.${m.body}`)} /></View>;
    if (m.kind === "emoji") return <Text style={{ fontSize: 28 }}>{m.body}</Text>;
    if (m.kind === "gift") {
      const g = gifts.get(m.body ?? "");
      return (
        <Row gap={0.75}>
          {g && <Image source={{ uri: giftIcon(g.iconUrl) }} style={{ width: 28, height: 28 }} contentFit="contain" />}
          <Txt variant="small" style={{ flex: 1 }}>{t("gr.giftMsg", { gift: g ? L(g.name) : m.body ?? "", n: Number(m.data.quantity ?? 1), to: ctx.names.get(String(m.data.receiverId)) ?? "…" })}</Txt>
        </Row>
      );
    }
    return <Txt variant="small">{m.body}</Txt>;
  };
  return (
    <View style={{ gap: S(1) }}>
      <Card padded={false} style={{ height: 360, overflow: "hidden" }}>
        <ScrollView ref={list} nestedScrollEnabled contentContainerStyle={{ padding: S(1.5), gap: S(1.25), flexGrow: 1 }} accessibilityLiveRegion="polite"
          scrollEventThrottle={64}
          onScroll={(e) => { const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent; near.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 120; }}
          onContentSizeChange={() => { if (near.current) list.current?.scrollToEnd({ animated: false }); }}>
          {state.loading && !items.length ? <Loading /> : state.error ? <ErrorState error={state.error} onRetry={load} /> : items.length === 0 ? <Txt variant="muted" style={{ textAlign: "center" }}>{t("gr.noMessages")}</Txt> : <>
            {state.more && <Button small kind="ghost" title={t("gr.earlier")} onPress={earlier} style={{ alignSelf: "center" }} />}
            {items.map((m) => (
              <View key={m.id} style={{ flexDirection: "row", gap: S(1), alignItems: "flex-start", opacity: m.kind === "system" ? 0.85 : 1 }}>
                {m.user ? <Avatar uri={m.user.avatarUrl} name={m.user.displayName} size={28} /> : <View style={{ width: 28 }} />}
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  {m.user && <Txt variant="faint" numberOfLines={1}><Text style={{ color: m.userId === ctx.uid ? C.violet : C.text, fontFamily: FONT.bold }}>{m.user.displayName}</Text> · {timeAgo(m.createdAt, t)}</Txt>}
                  {body(m)}
                  {Object.keys(m.reactions ?? {}).length > 0 && (
                    <Row gap={0.5} style={{ flexWrap: "wrap" }}>
                      {Object.entries(m.reactions).map(([e, us]) => (
                        <Pressable key={e} accessibilityRole="button" accessibilityLabel={`${e} ${us.length}`} onPress={() => react(m.id, e)}
                          style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: R.pill, borderWidth: 1, borderColor: us.includes(ctx.uid) ? C.violet : C.border, backgroundColor: us.includes(ctx.uid) ? C.purpleSoft : C.surface2 }}>
                          <Text style={{ color: C.text, fontSize: F.xs }}>{e} {us.length}</Text>
                        </Pressable>
                      ))}
                    </Row>
                  )}
                  {reactFor === m.id && (
                    <Row gap={0.25} style={{ flexWrap: "wrap" }}>
                      {EMOJIS.map((e) => <Pressable key={e} accessibilityRole="button" accessibilityLabel={e} onPress={() => react(m.id, e)} style={{ padding: 4 }}><Text style={{ fontSize: 20 }}>{e}</Text></Pressable>)}
                    </Row>
                  )}
                </View>
                {m.kind !== "system" && !m.deletedAt && (
                  <Row gap={0}>
                    <TinyIcon name="smile" label={t("gr.react")} onPress={() => setReactFor(reactFor === m.id ? null : m.id)} />
                    {(m.userId === ctx.uid || ctx.can("mute")) && <TinyIcon name="trash" label={t("gr.deleteMsg")} onPress={() => del(m.id)} />}
                  </Row>
                )}
              </View>
            ))}
          </>}
        </ScrollView>
      </Card>
      {muted ? <Notice kind="info" text={t("gr.chatMuted")} /> : st.chat === "off" && st.adminLocks?.chat ? <Notice kind="info" text={t("errors.chat_locked")} /> : st.chat === "off" && !ctx.can("mute") ? <Notice kind="info" text={t("errors.chat_off")} /> : <>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: S(0.75) }} keyboardShouldPersistTaps="handled">
          {QUICK.map((k) => <Chip key={k} label={t(`gr.quick.${k}`)} onPress={busy ? undefined : () => post("quick", k)} />)}
        </ScrollView>
        <Field value={text} maxLength={500} placeholder={t("gr.typeMessage")} accessibilityLabel={t("gr.typeMessage")} onChangeText={setText} onFocus={onFocusInput}
          returnKeyType="send" onSubmitEditing={sendText} blurOnSubmit={false}
          right={<Row gap={0}>
            {giftsOn && ctx.data.room.members.length > 1 && <IconButton name="gift" label={t("gr.sendGift")} color={C.gold} onPress={() => setPickGift(true)} />}
            <IconButton name="send" label={t("common.send")} color={C.violet} disabled={busy || !text.trim()} onPress={sendText} />
          </Row>} />
        <Row gap={0.25} style={{ flexWrap: "wrap" }}>
          {EMOJIS.map((e) => <Pressable key={e} accessibilityRole="button" accessibilityLabel={`${t("gr.chat")} ${e}`} disabled={busy} onPress={() => post("emoji", e)} style={({ pressed }) => ({ width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? C.surface3 : "transparent" })}><Text style={{ fontSize: 22 }}>{e}</Text></Pressable>)}
        </Row>
      </>}
      {pickGift && !giftTo && (
        <Sheet title={t("gr.sendGift")} onClose={() => setPickGift(false)}>
          {ctx.data.room.members.filter((m) => m.id !== ctx.uid).map((m) => (
            <Pressable key={m.id} accessibilityRole="button" accessibilityLabel={m.displayName} onPress={() => setGiftTo(m.id)}>
              <Card style={{ flexDirection: "row", alignItems: "center", gap: S(1.5) }}>
                <Avatar uri={m.avatarUrl} name={m.displayName} size={32} online={m.present} />
                <Txt variant="bold" style={{ flex: 1 }}>{m.displayName}</Txt>
                <Icon name="gift" size={18} color={C.gold} />
              </Card>
            </Pressable>
          ))}
        </Sheet>
      )}
      {giftTo && <GiftPicker receiverId={giftTo} gameRoomId={roomId} onClose={() => { setGiftTo(null); setPickGift(false); }} />}
    </View>
  );
}

function RoleBadge({ role }: { role: RoomMember["role"] }) {
  const { t } = useI18n();
  return role === "owner" ? <Pill tone="gold" icon="crown" text={t("gr.owner")} /> : role === "moderator" ? <Pill tone="gold" text={t("gr.moderator")} /> : null;
}

function MembersPanel({ ctx, onInvite }: { ctx: Ctx; onInvite: () => void }) {
  const { t } = useI18n();
  const { room, requests, invites } = ctx.data;
  const [sel, setSel] = useState<string | null>(null);
  const [permsFor, setPermsFor] = useState<{ id: string; perms: ModPerm[] } | null>(null);
  const answer = async (userId: string, accept: boolean) => { if (await ctx.call(`/requests/${userId}`, { body: { accept } })) ctx.reload(); };
  const micReqs = room.members.filter((m) => m.mic === "requested");
  const grant = async (userId: string, ok: boolean) => { await ctx.call(`/mic/${userId}`, { body: { grant: ok } }); };
  const target = sel ? room.members.find((x) => x.id === sel) ?? null : null;
  const person = (u: { avatarUrl: string | null; displayName: string }) => <Row gap={1} style={{ flex: 1 }}><Avatar uri={u.avatarUrl} name={u.displayName} size={28} /><Txt variant="small" numberOfLines={1} style={{ flex: 1 }}>{u.displayName}</Txt></Row>;
  return (
    <View style={{ gap: S(1) }}>
      {ctx.can("requests") && <Button small kind="secondary" icon="plus" title={t("gr.invite")} onPress={onInvite} style={{ alignSelf: "flex-start" }} />}
      {ctx.can("requests") && requests.length > 0 && (
        <Card style={{ gap: S(1) }}>
          <Txt variant="bold">{t("gr.requests")}</Txt>
          {requests.map((u) => (
            <Row key={u.id} gap={1}>
              {person(u)}
              <Button small title={t("gr.accept")} onPress={() => answer(u.id, true)} />
              <Button small kind="ghost" title={t("gr.reject")} onPress={() => answer(u.id, false)} />
            </Row>
          ))}
        </Card>
      )}
      {ctx.can("mic") && micReqs.length > 0 && (
        <Card style={{ gap: S(1) }}>
          <Txt variant="bold">{t("gr.micRequests")}</Txt>
          {micReqs.map((u) => (
            <Row key={u.id} gap={1}>
              {person(u)}
              <Button small title={t("gr.grantMic")} onPress={() => grant(u.id, true)} />
              <Button small kind="ghost" title={t("gr.reject")} onPress={() => grant(u.id, false)} />
            </Row>
          ))}
        </Card>
      )}
      {ctx.can("requests") && invites.length > 0 && <Txt variant="faint">{t("gr.pendingInvites")}: {invites.map((u) => u.displayName).join("، ")}</Txt>}
      {room.members.map((m) => (
        <Card key={m.id} style={{ flexDirection: "row", alignItems: "center", gap: S(1) }}>
          <Avatar uri={m.avatarUrl} name={m.displayName} size={32} online={m.present} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Txt variant="bold" numberOfLines={1} style={{ fontSize: F.sm }}>{m.displayName}{m.id === ctx.uid ? ` · ${t("gr.you")}` : ""}</Txt>
            <Row gap={0.5} style={{ flexWrap: "wrap" }}>
              <RoleBadge role={m.role} />
              {m.id === room.actingManagerId && m.role !== "owner" && <Pill tone="gold" text={t("gr.actingManager")} />}
              {m.id === room.settings.successorId && <Pill text={t("gr.successor")} />}
              <Txt variant="faint">{t("gr.wins", { n: m.wins })}</Txt>
              {m.mic === "granted" && !m.micMuted && <Icon name="mic" size={14} color={C.success} />}
              {m.micMuted && <Icon name="mic-off" size={14} color={C.danger} />}
              {m.chatMuted && <Pill text={t("gr.chatMuted")} />}
              {!m.online && <Txt variant="faint">{t("gr.offline")}</Txt>}
            </Row>
          </View>
          {m.id !== ctx.uid && (ctx.isOwner || MOD_PERMS.some((p) => ctx.can(p))) && <IconButton name="more" label={`${t("gr.manage")} ${m.displayName}`} onPress={() => setSel(m.id)} />}
        </Card>
      ))}
      {target && <MemberActions ctx={ctx} m={target} onClose={() => setSel(null)} onPerms={(perms) => setPermsFor({ id: target.id, perms })} />}
      {permsFor && <PermsSheet ctx={ctx} m={room.members.find((x) => x.id === permsFor.id) ?? null} initial={permsFor.perms} onClose={() => setPermsFor(null)} />}
    </View>
  );
}

/** أدوات إدارة عضو حسب صلاحيات من يديرها (المالك أو مشرف بصلاحيات محددة) */
function MemberActions({ ctx, m, onClose, onPerms }: { ctx: Ctx; m: RoomMember; onClose: () => void; onPerms: (initial: ModPerm[]) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { room } = ctx.data;
  const isOwnerTarget = m.id === room.ownerId;
  const canKick = ctx.can("kick") && !isOwnerTarget && (m.role !== "moderator" || ctx.isOwner);
  const run = async (path: string, body: unknown, after?: () => void) => { if (await ctx.call(path, { body })) { toast(t("common.done")); after?.(); } };
  const kick = async (ban: boolean) => {
    const label = ban ? t("gr.ban") : t("gr.kick");
    if (await confirmAction(label, t(ban ? "gr.banConfirm" : "gr.kickConfirm", { name: m.displayName }), label, t("common.cancel"))) void run(`/members/${m.id}/kick`, { ban });
  };
  const transfer = async () => {
    if (await confirmAction(t("gr.transfer"), t("gr.transferConfirm", { name: m.displayName }), t("gr.transfer"), t("common.cancel"))) void run("/transfer", { userId: m.id }, () => ctx.reload());
  };
  const successor = async () => {
    try { await api(`/game-rooms/${room.id}`, { method: "PATCH", body: { settings: { successorId: m.id } } }); toast(t("common.done")); }
    catch (e) { toast(errorText(e, t)); }
  };
  const actions: SheetAction[] = [
    ...(ctx.can("mic") && !isOwnerTarget ? [
      { label: m.mic === "granted" ? t("gr.revokeMic") : t("gr.grantMic"), icon: "mic", onPress: () => run(`/mic/${m.id}`, { grant: m.mic !== "granted" }) },
      { label: m.micMuted ? t("gr.unmuteMic") : t("gr.muteMic"), icon: "mic-off", onPress: () => run(`/mic/${m.id}`, { muted: !m.micMuted }) },
    ] : []),
    ...(ctx.can("mute") && !isOwnerTarget ? [{ label: m.chatMuted ? t("gr.unmuteChat") : t("gr.muteChat"), icon: "chat", onPress: () => run(`/members/${m.id}/mute`, { minutes: m.chatMuted ? 0 : 10 }) }] : []),
    ...(ctx.can("queue") && !room.queue.some((q) => q.userId === m.id || q.partnerId === m.id) ? [{ label: t("gr.joinQueue"), icon: "plus", onPress: () => run(`/queue/${m.id}`, {}) }] : []),
    ...(ctx.isOwner && !isOwnerTarget ? (m.role === "moderator"
      ? [{ label: t("gr.perms"), icon: "sliders", onPress: () => onPerms([]) }, { label: t("gr.removeModerator"), icon: "shield", onPress: () => run(`/members/${m.id}/role`, { role: "member", perms: [] }) }]
      : [{ label: t("gr.makeModerator"), icon: "shield", onPress: () => onPerms(["requests", "spectators", "queue", "mute", "mic"]) }]) : []),
    ...(ctx.isOwner && !isOwnerTarget && room.settings.successorId !== m.id ? [{ label: t("gr.makeSuccessor"), icon: "star", onPress: () => { void successor(); } }] : []),
    ...(ctx.isOwner && !isOwnerTarget ? [{ label: t("gr.transfer"), icon: "crown", onPress: () => { void transfer(); } }] : []),
    ...(canKick ? [
      { label: t("gr.kick"), icon: "logout", destructive: true, onPress: () => { void kick(false); } },
      { label: t("gr.ban"), icon: "block", destructive: true, onPress: () => { void kick(true); } },
    ] : []),
  ];
  // ActionSheet يغلق نفسه (onClose) ثم ينفذ الإجراء؛ لوحة الصلاحيات تُفتح من قائمة الأعضاء
  return <ActionSheet visible onClose={onClose} title={m.displayName} actions={actions} />;
}

/** صلاحيات المشرف: يختار المالك ما يحق له (الطلبات، المشاهدون، الطابور، الكتم، الطرد، الميكروفون، الإدارة) */
function PermsSheet({ ctx, m, initial, onClose }: { ctx: Ctx; m: RoomMember | null; initial: ModPerm[]; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [perms, setPerms] = useState<ModPerm[]>(initial);
  const [busy, setBusy] = useState(false);
  if (!m) return null;
  const save = async () => { setBusy(true); if (await ctx.call(`/members/${m.id}/role`, { body: { role: "moderator", perms } })) { toast(t("common.done")); onClose(); } else setBusy(false); };
  return (
    <Sheet title={`${t("gr.perms")} · ${m.displayName}`} onClose={onClose}>
      {MOD_PERMS.map((p) => <Toggle key={p} label={t(`gr.perm.${p}`)} value={perms.includes(p)} onChange={(on) => setPerms(on ? [...perms, p] : perms.filter((x) => x !== p))} />)}
      <Button title={t("gr.makeModerator")} loading={busy} onPress={save} full />
    </Sheet>
  );
}

function SpectatorsPanel({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const { room } = ctx.data;
  const remove = async (id: string) => {
    const name = ctx.names.get(id) ?? "";
    if (await confirmAction(t("gr.kick"), t("gr.kickConfirm", { name }), t("gr.kick"), t("common.cancel"))) await ctx.call(`/members/${id}/kick`, { body: { ban: false } });
  };
  if (room.settings.spectators === "off") return <Txt variant="muted">{t("gr.spectatorPolicies.off")}</Txt>;
  return (
    <View style={{ gap: S(1) }}>
      {room.spectators.length === 0 ? <Txt variant="muted">{t("common.empty")}</Txt> : room.spectators.map((x) => (
        <Card key={x.id} style={{ flexDirection: "row", alignItems: "center", gap: S(1) }}>
          <Avatar uri={x.avatarUrl} name={x.displayName} size={28} />
          <Txt variant="small" style={{ flex: 1 }} numberOfLines={1}>{x.displayName ?? "…"}{x.id === ctx.uid ? ` · ${t("gr.you")}` : ""}</Txt>
          <Pill text={x.member ? t("gr.member") : t("gr.guest")} />
          {x.id !== ctx.uid && x.id !== room.ownerId && (x.member ? ctx.can("kick") : ctx.can("spectators")) && <IconButton name="x" size={18} label={`${t("gr.kick")} ${x.displayName ?? ""}`} onPress={() => remove(x.id)} />}
        </Card>
      ))}
    </View>
  );
}

type PastMatch = { id: string; mode: string; finishedAt: string; ai: Record<string, string> | null; players: (UserCard & { seat: number; team: number | null; result: "win" | "loss" | "draw" | null; score: number })[] };
function ResultsPanel({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const s = useAsync(() => api<{ items: PastMatch[] }>(`/game-rooms/${ctx.data.room.id}/matches`), [ctx.data.room.id, ctx.data.room.matchesPlayed]);
  if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />;
  if (!s.data) return <Loading />;
  if (s.data.items.length === 0) return <Txt variant="muted">{t("common.empty")}</Txt>;
  return (
    <View style={{ gap: S(1) }}>
      <Txt variant="bold">{t("gr.lastMatches")}</Txt>
      {s.data.items.map((m) => (
        <Pressable key={m.id} accessibilityRole="button" onPress={() => router.push(`/games/${m.id}`)}>
          <Card style={{ gap: 4 }}>
            <Txt variant="faint">{timeAgo(m.finishedAt, t)} · {t(`gr.modes.${m.mode}`)}</Txt>
            {[...m.players].sort((a, b) => a.seat - b.seat).map((p) => (
              <Row key={p.id} style={{ justifyContent: "space-between" }}>
                <Txt variant="small" style={{ flex: 1 }} numberOfLines={1}>{p.displayName}{p.team !== null ? ` · ${t("gr.teamN", { n: p.team + 1 })}` : ""}</Txt>
                <Pill tone={p.result === "win" ? "success" : p.result === "loss" ? "danger" : "default"} text={p.result === "win" ? t("games.won") : p.result === "loss" ? t("games.lost") : t("games.draw")} />
              </Row>
            ))}
            {m.ai && Object.keys(m.ai).length > 0 && <Txt variant="faint">{Object.values(m.ai).map((l) => t("gr.aiPlayer", { level: t(`gr.levels.${l}`) })).join("، ")}</Txt>}
          </Card>
        </Pressable>
      ))}
    </View>
  );
}

function SettingsSheet({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const { t } = useI18n();
  const { room } = ctx.data;
  const games = useAsync(loadGames, []);
  const [title, setTitle] = useState(room.title);
  const [isPublic, setPublic] = useState(room.isPublic);
  const [settings, setSettings] = useState<RoomSettings>(room.settings);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const game = games.data?.items.find((g) => g.slug === room.game);
  const inMatch = !!room.match && (room.match.status === "playing" || room.match.status === "waiting");
  const save = async () => {
    setBusy(true); setErr(null);
    const patch: Partial<RoomSettings> = {};
    for (const k of Object.keys(settings) as (keyof RoomSettings)[]) if (settings[k] !== room.settings[k]) (patch as Record<string, unknown>)[k] = settings[k];
    try {
      const r = await api<RoomFor>(`/game-rooms/${room.id}`, { method: "PATCH", body: { title: title.trim() !== room.title ? title.trim() : undefined, isPublic: isPublic !== room.isPublic ? isPublic : undefined, settings: patch } });
      ctx.setData(r);
      onClose();
    } catch (e) { setErr(errorText(e, t)); setBusy(false); }
  };
  return (
    <Sheet title={t("gr.settings")} onClose={onClose}>
      {games.error ? <ErrorState error={games.error} onRetry={games.reload} /> : !game ? <Loading /> : <>
        <Field label={t("gr.title")} value={title} maxLength={80} onChangeText={setTitle} />
        <Row gap={0.75}>
          <Chip icon="lock" label={t("gr.private")} active={!isPublic} onPress={() => setPublic(false)} />
          <Chip icon="globe" label={t("gr.public")} active={isPublic} onPress={() => setPublic(true)} />
        </Row>
        <RoomSettingsFields game={game} value={settings} onChange={setSettings} lockShape={inMatch} owner={ctx.isOwner} members={room.members.filter((m) => m.id !== room.ownerId)} />
        {err && <Notice text={err} />}
        <Button title={t("common.save")} loading={busy} disabled={busy || !title.trim()} onPress={save} full />
      </>}
    </Sheet>
  );
}

function InviteSheet({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [sent, setSent] = useState<string[]>([]);
  const invite = async (u: UserCard) => { if (await ctx.call("/invite", { body: { userId: u.id } })) { setSent((x) => [...x, u.id]); toast(t("gr.inviteSent")); } };
  return (
    <Sheet title={t("gr.invite")} onClose={onClose}>
      <PeoplePicker label={t("gr.searchUsers")} onPick={invite} exclude={[ctx.uid, ...sent, ...ctx.data.room.members.map((m) => m.id)]} />
    </Sheet>
  );
}

/** المغادرة: العضو يغادر مباشرة؛ المالك يختار نقل الملكية أو تسليمها للبديل أو إغلاق الغرفة */
function LeaveSheet({ ctx, onClose, onLeft }: { ctx: Ctx; onClose: () => void; onLeft: () => void }) {
  const { t } = useI18n();
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const leave = async (body: Record<string, unknown>) => { setBusy(true); if (await ctx.call("/leave", { body })) { onClose(); onLeft(); } else setBusy(false); };
  const others = ctx.data.room.members.filter((m) => m.id !== ctx.uid);
  if (!ctx.isOwner) return (
    <Sheet title={t("gr.leave")} onClose={onClose}>
      <Txt variant="small">{t("gr.leaveConfirm")}</Txt>
      <Button title={t("gr.leave")} loading={busy} onPress={() => leave({})} full />
    </Sheet>
  );
  return (
    <Sheet title={t("gr.leave")} onClose={onClose}>
      <Txt variant="small">{t("gr.ownerLeave")}</Txt>
      {others.length > 0 && <Button kind="secondary" title={t("gr.ownerLeaveSuccessor")} disabled={busy} onPress={() => leave({ ownerAction: "successor" })} full />}
      {others.length > 0 && (
        <Card style={{ gap: S(1) }}>
          <Choice label={t("gr.ownerLeaveTransfer")} value={to} options={others.map((m) => [m.id, m.displayName] as [string, string])} onChange={setTo} />
          <Button small kind="secondary" title={t("gr.transfer")} disabled={!to || busy} onPress={() => leave({ ownerAction: "transfer", userId: to })} />
        </Card>
      )}
      <Button kind="danger" title={t("gr.ownerLeaveClose")} disabled={busy}
        onPress={async () => { if (await confirmAction(t("gr.ownerLeaveClose"), t("gr.closeConfirm"), t("gr.close"), t("common.cancel"))) void leave({ ownerAction: "close" }); }} full />
    </Sheet>
  );
}
