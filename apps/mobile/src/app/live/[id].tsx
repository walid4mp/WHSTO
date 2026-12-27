import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type ScrollViewInstance } from "react-native";
import { Image } from "expo-image";
import { router, useLocalSearchParams, usePreventRemove } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { fmtNum } from "@whsto/i18n";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { confirmAction } from "../../lib/confirm";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { getSocket, holdSocket } from "../../lib/realtime";
import { VideoSurface, screenShareSupported } from "../../lib/rtc";
import { useAsync } from "../../lib/useAsync";
import { useRtc, type RtcPeer } from "../../lib/useRtc";
import { C, FONT, G, R, S } from "../../lib/theme";
import { ActionSheet, Avatar, Button, Empty, ErrorState, Field, Gradient, Loading, Row, Sheet, Txt, useToast, type SheetAction } from "../../components/ui";
import { FloatUp, useFx, type GiftEvent } from "../../components/motion";
import { Icon } from "../../components/Icon";
import { GiftPicker, giftIcon } from "../../components/Gifts";
import { RoundBtn } from "../../components/Calls";
import type { LiveComment, LiveHost, LivePinned, LiveT, LiveViewer } from "../../components/live";
import { typeOf, useVerificationTypes } from "../../lib/verification";
import { useComposerInset } from "../../lib/keyboard";

type Rtc = { url: string; token: string };
type Loc = { ar: string; en: string; fr: string };
type GiftEvt = { id: string; quantity: number; sender: LiveHost; gift: { iconUrl: string; name: Loc } };
const WHITE = "#FFFFFF";
const GLASS = "rgba(0,0,0,0.45)";

/**
 * شاشة البث المباشر بملء الشاشة: المضيف يبث بالكاميرا والميكروفون (ومشاركة الشاشة على Android)، والمشاهد يرى البث
 * ويعلّق ويعجب ويرسل الهدايا، والضيف المدعو ينشر صوته وصورته. نفس سلوك الويب وأحداث Socket.IO نفسها.
 */
export default function LiveScreen() {
  // الشاشة تبقى مضاءة أثناء البث. الإلغاء قد يسبق التفعيل عند الخروج السريع (على الويب يرمي خطأ): نتجاهله كما في المكالمات
  useEffect(() => {
    activateKeepAwakeAsync("whsto-live").catch(() => {});
    return () => { deactivateKeepAwake("whsto-live").catch(() => {}); };
  }, []);
  // البث يبقى متصلاً حين ينتقل التطبيق إلى الخلفية
  useEffect(() => holdSocket(), []);
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, locale, rtl } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const fx = useFx();
  const ins = useSafeAreaInsets();
  const bottomInset = useComposerInset();
  const { height } = useWindowDimensions();
  const s = useAsync(() => api<{ live: LiveT }>(`/live/${id}`), [id]);
  const live = s.data?.live;
  const isHost = !!live && live.hostId === user?.id;
  const [rtc, setRtc] = useState<Rtc | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const [joinErr, setJoinErr] = useState<unknown>(null);
  const [comments, setComments] = useState<LiveComment[]>([]);
  const [viewers, setViewers] = useState<number | null>(null);
  const [likes, setLikes] = useState<number | null>(null);
  const [people, setPeople] = useState<LiveViewer[]>([]);
  const [ended, setEnded] = useState(false);
  const [invited, setInvited] = useState(false);
  const [announcement, setAnnouncement] = useState<string | null | undefined>(undefined);
  const [giftFeed, setGiftFeed] = useState<{ id: string; text: string; icon: string }[]>([]);
  const [hearts, setHearts] = useState<{ k: number; x: number }[]>([]);
  const [sheet, setSheet] = useState<null | "viewers" | "invite" | "gift">(null);
  const [target, setTarget] = useState<LiveViewer | null>(null);
  const [cmtMenu, setCmtMenu] = useState<LiveComment | null>(null);
  const [pinned, setPinned] = useState<LivePinned | null | undefined>(undefined);
  useVerificationTypes();
  const [body, setBody] = useState("");
  const listRef = useRef<ScrollViewInstance>(null);
  const roleRef = useRef<string | null>(null);
  const endedRef = useRef(false);
  const leavingRef = useRef(false);
  const wasConnected = useRef(false);
  const publishing = isHost || role === "guest";
  const canModerate = isHost || role === "moderator" || !!user?.adminRole;
  const media = useRtc(rtc, { mic: publishing, camera: publishing, speaker: true });
  const L = (n: Loc) => n[locale as keyof Loc] ?? n.en;
  useEffect(() => { roleRef.current = role; }, [role]);

  const loadPeople = useCallback(() => { api<{ items: LiveViewer[] }>(`/live/${id}/viewers`).then((r) => setPeople(r.items), () => {}); }, [id]);
  // الدخول: المضيف يبدأ البث (رمز ناشر)، والمشاهد ينضم (رمز مشاهدة، أو ناشر إن كان ضيفاً)
  const enter = useCallback(async () => {
    if (!live) return;
    if (live.hostId === user?.id) {
      const r = await api<{ rtc: Rtc }>(`/live/${id}/start`, { body: {} });
      setRtc(r.rtc); setRole("host");
    } else {
      const r = await api<{ rtc: Rtc | null; role: string }>(`/live/${id}/join`, { body: {} });
      setRtc(r.rtc); setRole(r.role); setInvited(r.role === "invited");
    }
  }, [id, live, user?.id]);

  useEffect(() => {
    if (!live || live.status === "ended") return;
    let cancelled = false;
    (async () => {
      try {
        if (live.hostId !== user?.id && live.status !== "live") return;
        await enter();
        if (cancelled) return;
        setJoined(true);
        const c = await api<{ items: LiveComment[] }>(`/live/${id}/comments`);
        if (!cancelled) setComments(c.items);
        loadPeople();
      } catch (e) { if (!cancelled) setJoinErr(e); }
    })();
    return () => { cancelled = true; if (live.hostId !== user?.id) api(`/live/${id}/leave`, { body: {} }).catch(() => {}); };
  }, [live?.id, live?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const burst = useCallback(() => {
    const k = Date.now() + Math.random();
    setHearts((h) => [...h.slice(-12), { k, x: Math.random() * 36 }]);
  }, []);

  useEffect(() => {
    const so = getSocket();
    if (!so || !joined) return;
    so.emit("live:subscribe", { liveId: id });
    const onC = (c: LiveComment) => setComments((x) => (x.some((y) => y.id === c.id) ? x : [...x.slice(-199), c]));
    const onR = (p: { id: string }) => setComments((x) => x.filter((c) => c.id !== p.id));
    const onV = (p: { liveId: string; count: number }) => { if (p.liveId !== id) return; setViewers(p.count); loadPeople(); };
    const onLk = (p: { liveId: string; total: number; from: string }) => { if (p.liveId !== id) return; setLikes(p.total); if (p.from !== user?.id) burst(); };
    const onE = (p: { liveId: string }) => { if (p.liveId !== id) return; endedRef.current = true; setEnded(true); setRtc(null); };
    const onA = (p: { liveId: string; text: string | null }) => { if (p.liveId === id) setAnnouncement(p.text); };
    const onPin = (p: { liveId: string; comment: LivePinned | null }) => { if (p.liveId === id) setPinned(p.comment); };
    const onG = (p: GiftEvt) => {
      setGiftFeed((x) => [...x.slice(-3), { id: p.id, icon: p.gift.iconUrl, text: `${p.sender.displayName} · ${L(p.gift.name)} ×${p.quantity}` }]);
      // تأثير الهدية الكبير وسط الشاشة لكل الحاضرين (يصل الحدث للمرسل أيضاً فلا يُعرض مرتين)
      fx.play(p as unknown as GiftEvent);
      setTimeout(() => setGiftFeed((x) => x.filter((g) => g.id !== p.id)), 6000);
    };
    // تغيّر الأدوار: دعوة ضيف، إنهاء ظهوره (الخادم يقطع اتصاله كناشر فيعود مشاهداً)، تعيين مشرف، حظر
    const onM = (p: { liveId: string; userId: string; role: string }) => {
      if (p.liveId !== id) return;
      loadPeople();
      if (p.userId !== user?.id) return;
      const prev = roleRef.current;
      setRole(p.role);
      if (p.role === "invited") setInvited(true);
      if (p.role === "banned") { leavingRef.current = true; setRtc(null); toast(t("live.bannedMsg")); router.back(); }
      if (p.role === "viewer" && prev === "guest") toast(t("live.removedAsGuest"));
      if (p.role === "moderator" || (p.role === "viewer" && prev === "moderator")) toast(t("rooms.roleChanged"));
    };
    const onReconnect = () => so.emit("live:subscribe", { liveId: id });
    so.on("live:comment", onC); so.on("live:comment-removed", onR); so.on("live:viewers", onV); so.on("live:likes", onLk); so.on("live:ended", onE);
    so.on("live:announcement", onA); so.on("live:pinned", onPin); so.on("live:gift", onG); so.on("live:member", onM); so.io.on("reconnect", onReconnect);
    return () => {
      so.emit("live:unsubscribe", { liveId: id });
      so.off("live:comment", onC); so.off("live:comment-removed", onR); so.off("live:viewers", onV); so.off("live:likes", onLk); so.off("live:ended", onE);
      so.off("live:announcement", onA); so.off("live:pinned", onPin); so.off("live:gift", onG); so.off("live:member", onM); so.io.off("reconnect", onReconnect);
    };
  }, [joined, id, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // انقطاع من الخادم أثناء البث (إنهاء ظهور الضيف، تبديل الشبكة): دخول جديد برمز جديد ما لم ينتهِ البث
  useEffect(() => {
    if (media.state === "connected") { wasConnected.current = true; return; }
    if (media.state !== "idle" || !wasConnected.current) return;
    wasConnected.current = false;
    const tm = setTimeout(() => { if (!endedRef.current && !leavingRef.current) enter().catch(() => setRtc(null)); }, 1200);
    return () => clearTimeout(tm);
  }, [media.state]); // eslint-disable-line react-hooks/exhaustive-deps

  const end = useCallback(async () => {
    if (!(await confirmAction(t("live.end"), t("live.endConfirm"), t("live.end"), t("common.cancel")))) return false;
    try { await api(`/live/${id}/end`, { body: {} }); } catch (x) { toast(errorText(x, t)); return false; }
    endedRef.current = true; setEnded(true); setRtc(null);
    return true;
  }, [id, t, toast]);
  // المضيف لا يغادر بثاً جارياً بالرجوع دون تأكيد إنهائه
  usePreventRemove(isHost && !ended && live?.status !== "ended", ({ repeat }) => {
    end().then((ok) => { if (ok) repeat(); });
  });

  const send = async () => {
    const b = body.trim();
    if (!b) return;
    setBody("");
    try {
      const r = await api<{ comment: LiveComment }>(`/live/${id}/comments`, { body: { body: b } });
      setComments((x) => (x.some((y) => y.id === r.comment.id) ? x : [...x, r.comment]));
    } catch (x) { toast(errorText(x, t)); setBody(b); }
  };
  const like = () => { burst(); api<{ total: number }>(`/live/${id}/like`, { body: { count: 1 } }).then((r) => setLikes(r.total), (x) => toast(errorText(x, t))); };
  const acceptGuest = async () => {
    try {
      const r = await api<{ rtc: Rtc }>(`/live/${id}/guest/accept`, { body: {} });
      setInvited(false); setRole("guest"); setRtc(r.rtc); toast(t("live.youAreGuest"));
    } catch (x) { toast(errorText(x, t)); setInvited(false); }
  };
  const member = async (userId: string, action: string, ok?: string) => {
    try { await api(`/live/${id}/members/${userId}/${action}`, { body: {} }); if (ok) toast(ok); loadPeople(); return true; }
    catch (x) { toast(errorText(x, t)); return false; }
  };
  const removeComment = (cid: string) => { api(`/live/${id}/comments/${cid}`, { method: "DELETE" }).catch((x) => toast(errorText(x, t))); };
  const toggleMic = async () => { if (!(await media.setMic(!media.micOn))) toast(t("rtc.micDenied")); };
  const toggleCam = async () => { if (!(await media.setCamera(!media.camOn))) toast(t("rtc.camDenied")); };
  const toggleScreen = async () => { if (!(await media.setScreen(!media.screenOn)) && !media.screenOn) toast(t("rtc.screenDenied")); };
  const close = () => { if (!isHost) leavingRef.current = true; router.back(); };

  if (s.loading && !s.data) return <View style={{ flex: 1, backgroundColor: "#000", justifyContent: "center" }}><Loading /></View>;
  if (s.error || !live) return <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: ins.top, justifyContent: "center" }}><ErrorState error={s.error} onRetry={s.reload} /><Button kind="secondary" title={t("common.back")} onPress={() => router.back()} style={{ alignSelf: "center" }} /></View>;

  const over = ended || live.status === "ended";
  const hostPeer = media.peers.find((p) => p.identity === live.hostId);
  const guestPeers = media.peers.filter((p) => p.identity !== live.hostId && (p.camera || p.micOn || p.isLocal && publishing));
  const personOf = (uid: string) => (uid === live.hostId ? live.host : people.find((p) => p.id === uid));
  // المضيف يرى كاميرته (لا شاشته المشتركة كي لا تتكرر الصورة داخل نفسها)، والمشاهد يرى الشاشة المشتركة إن وُجدت
  const mainTrack = hostPeer?.isLocal ? hostPeer.camera ?? undefined : hostPeer?.screen ?? hostPeer?.camera;
  const showingScreen = !!hostPeer && !hostPeer.isLocal && !!hostPeer.screen;
  const placeholder = joinErr ? errorText(joinErr, t)
    : joined && !rtc ? t("live.chatOnly")
    : media.state === "error" ? t("rtc.failed")
    : media.state === "reconnecting" ? t("rtc.reconnecting")
    : !joined || media.state !== "connected" ? t("rtc.connecting")
    : isHost ? t("live.cameraOff")
    : t("live.waitingHost");
  const shownAnnouncement = announcement === undefined ? live.announcement : announcement;
  const shownPinned = pinned === undefined ? live.pinnedComment ?? null : pinned;
  // تثبيت التعليقات: للمضيف صاحب ميزة liveExclusive (التحقق النهائي في الخادم)
  const canPin = isHost && !!typeOf(user?.verifiedType)?.benefits.liveExclusive;
  const pin = async (commentId: string | null) => { try { const r = await api<{ pinned: LivePinned | null }>(`/live/${id}/pin`, { body: { commentId } }); setPinned(r.pinned); } catch (e) { toast(errorText(e, t)); } };
  const roleLabel = (r?: string) => (r === "host" ? t("live.host") : r === "guest" ? t("live.guest") : r === "moderator" ? t("live.moderator") : "");

  const viewerActions: SheetAction[] = target ? [
    { label: t("nav.profile"), icon: "user", onPress: () => router.push(`/u/${target.username}`) },
    ...(isHost && target.role === "viewer" ? [{ label: t("live.inviteGuest"), icon: "video", onPress: () => { member(target.id, "invite_guest", t("live.guestInvited")); } }] : []),
    ...(isHost && (target.role === "guest" || target.role === "invited") ? [{ label: t("live.removeGuest"), icon: "x", onPress: () => { member(target.id, "remove_guest"); } }] : []),
    ...(isHost && target.role !== "moderator" ? [{ label: t("live.makeMod"), icon: "shield", onPress: () => { member(target.id, "make_moderator"); } }] : []),
    ...(isHost && target.role === "moderator" ? [{ label: t("live.removeMod"), icon: "shield", onPress: () => { member(target.id, "remove_moderator"); } }] : []),
    ...(isHost || target.role !== "moderator" ? [{ label: t("live.ban"), icon: "block", destructive: true, onPress: async () => { if (await confirmAction(t("live.ban"), target.displayName, t("live.ban"), t("common.cancel"))) member(target.id, "ban"); } }] : []),
  ] : [];
  const commentActions: SheetAction[] = cmtMenu ? [
    { label: t("nav.profile"), icon: "user", onPress: () => router.push(`/u/${cmtMenu.user.username}`) },
    ...(canPin ? [{ label: t("live.pin"), icon: "pin", onPress: () => { void pin(cmtMenu.id); } }] : []),
    ...(canModerate ? [{ label: t("common.delete"), icon: "trash", destructive: true, onPress: () => removeComment(cmtMenu.id) }] : []),
    ...(canModerate && cmtMenu.user.id !== live.hostId && cmtMenu.user.id !== user?.id && cmtMenu.role !== "moderator"
      ? [{ label: t("live.ban"), icon: "block", destructive: true, onPress: async () => { if (await confirmAction(t("live.ban"), cmtMenu.user.displayName, t("live.ban"), t("common.cancel"))) member(cmtMenu.user.id, "ban"); } }] : []),
  ] : [];

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      {/* طبقة الفيديو */}
      {over ? null : mainTrack ? (
        <VideoSurface track={mainTrack} fit={showingScreen ? "contain" : "cover"} mirror={!!hostPeer?.isLocal && media.facing === "user"} style={StyleSheet.absoluteFill} />
      ) : (
        <Gradient colors={G.live} horizontal={false} style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", gap: S(1.5), opacity: 0.9 }]}>
          <Avatar uri={live.host.avatarUrl} name={live.host.displayName} size={112} ring="live" />
          <Txt variant="muted" accessibilityLiveRegion="polite" style={{ color: WHITE, textAlign: "center", paddingHorizontal: S(4) }}>{placeholder}</Txt>
          {!!joinErr && <Button small kind="secondary" title={t("common.retry")} icon="refresh" onPress={() => { setJoinErr(null); enter().then(() => setJoined(true), setJoinErr); }} />}
          {!joinErr && media.state === "error" && <Button small kind="secondary" title={t("common.retry")} icon="refresh" onPress={() => { enter().catch(setJoinErr); }} />}
        </Gradient>
      )}

      {/* الأعلى: المضيف، العنوان، المشاهدون، الإعجابات، الإغلاق */}
      <Gradient colors={["rgba(0,0,0,0.6)", "transparent"]} horizontal={false} style={{ position: "absolute", top: 0, start: 0, end: 0, paddingTop: ins.top + S(1), paddingHorizontal: S(1.5), paddingBottom: S(4), gap: S(1) }}>
        <Row gap={1}>
          <Pressable onPress={() => router.push(`/u/${live.host.username}`)} accessibilityRole="button" accessibilityLabel={live.host.displayName} style={{ flexDirection: "row", alignItems: "center", gap: S(1), flex: 1, minWidth: 0, backgroundColor: GLASS, borderRadius: R.pill, padding: 4, paddingEnd: S(1.5) }}>
            <Avatar uri={live.host.avatarUrl} name={live.host.displayName} size={36} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: WHITE, fontFamily: FONT.bold, fontSize: 14, textAlign: rtl ? "right" : "left" }}>{live.host.displayName}</Text>
              <Text numberOfLines={1} style={{ color: "#E6E0F5", fontFamily: FONT.regular, fontSize: 12, textAlign: rtl ? "right" : "left" }}>{live.isPrivate ? "🔒 " : ""}{live.title}</Text>
            </View>
          </Pressable>
          {!over && <View style={{ backgroundColor: C.danger, borderRadius: R.pill, paddingHorizontal: S(1), paddingVertical: 3 }}><Text style={{ color: WHITE, fontFamily: FONT.bold, fontSize: 11 }}>● {t("live.nowLive")}</Text></View>}
          <Pressable onPress={() => canModerate && setSheet("viewers")} disabled={!canModerate} accessibilityRole="button" accessibilityLabel={t("live.viewersList")}
            style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: GLASS, borderRadius: R.pill, paddingHorizontal: S(1), paddingVertical: 5 }}>
            <Icon name="eye" size={14} color={WHITE} /><Text style={{ color: WHITE, fontFamily: FONT.semibold, fontSize: 12 }}>{fmtNum(viewers ?? live.viewers, locale)}</Text>
          </Pressable>
          <Pressable onPress={close} accessibilityRole="button" accessibilityLabel={isHost && !over ? t("live.end") : t("common.close")} hitSlop={8} style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: GLASS }}>
            <Icon name="x" size={20} color={WHITE} />
          </Pressable>
        </Row>
        <Row gap={1} style={{ flexWrap: "wrap" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: GLASS, borderRadius: R.pill, paddingHorizontal: S(1), paddingVertical: 3 }}>
            <Icon name="heart" size={13} color={WHITE} fill /><Text style={{ color: WHITE, fontFamily: FONT.semibold, fontSize: 12 }}>{fmtNum(likes ?? live.likeCount, locale)}</Text>
          </View>
          {isHost && !over && live.isPrivate && <Pressable onPress={() => setSheet("invite")} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: GLASS, borderRadius: R.pill, paddingHorizontal: S(1), paddingVertical: 3 }}><Icon name="plus" size={13} color={WHITE} /><Text style={{ color: WHITE, fontFamily: FONT.semibold, fontSize: 12 }}>{t("live.invite")}</Text></Pressable>}
          {!!shownAnnouncement && <View style={{ backgroundColor: "rgba(118,82,214,0.75)", borderRadius: R.md, paddingHorizontal: S(1), paddingVertical: 3, maxWidth: "100%" }}><Text style={{ color: WHITE, fontFamily: FONT.medium, fontSize: 12 }}>📣 {shownAnnouncement}</Text></View>}
        </Row>
      </Gradient>

      {/* الضيوف: صور صغيرة على الجانب */}
      {!over && guestPeers.length > 0 && (
        <View style={{ position: "absolute", top: ins.top + 112, end: S(1.5), gap: S(1) }}>
          {guestPeers.slice(0, 4).map((p) => <GuestTile key={p.identity} peer={p} person={personOf(p.identity)} mirror={p.isLocal && media.facing === "user"} onPress={() => { const v = people.find((x) => x.id === p.identity); if (isHost && v) setTarget(v); }} />)}
        </View>
      )}

      {/* أدوات الناشر (المضيف أو الضيف) */}
      {!over && publishing && rtc && (
        <View style={{ position: "absolute", end: S(1), bottom: height * 0.42, gap: S(0.5) }}>
          <RoundBtn size={44} icon={media.micOn ? "mic" : "mic-off"} label={t("rtc.mic")} bg={media.micOn ? GLASS : WHITE} fg={media.micOn ? WHITE : "#16121F"} onPress={toggleMic} disabled={!media.canPublish} />
          <RoundBtn size={44} icon="video" label={t("rtc.camera")} bg={media.camOn ? WHITE : GLASS} fg={media.camOn ? "#16121F" : WHITE} onPress={toggleCam} disabled={!media.canPublish} />
          {media.camOn && <RoundBtn size={44} icon="refresh" label={t("rtc.flip")} bg={GLASS} onPress={media.flipCamera} />}
          {isHost && screenShareSupported && <RoundBtn size={44} icon="screen" label={t(media.screenOn ? "rtc.stopScreen" : "rtc.screen")} bg={media.screenOn ? WHITE : GLASS} fg={media.screenOn ? "#16121F" : WHITE} onPress={toggleScreen} disabled={!media.canPublish} />}
        </View>
      )}

      {/* قلوب الإعجاب المتطايرة */}
      <View pointerEvents="none" style={{ position: "absolute", end: S(2), bottom: ins.bottom + 90, width: 80, height: 260 }}>
        {hearts.map((h) => <FloatingHeart key={h.k} x={h.x} onDone={() => setHearts((x) => x.filter((y) => y.k !== h.k))} />)}
      </View>

      {/* الأسفل: الهدايا، التعليقات، دعوة الضيف، وشريط الكتابة */}
      {over ? (
        <View style={[StyleSheet.absoluteFill, { justifyContent: "center", backgroundColor: C.bg }]}>
          <Empty icon="live" title={t("live.ended")} action={<Button small kind="secondary" title={t("common.back")} onPress={() => router.back()} />} />
        </View>
      ) : (
        <KeyboardAvoidingView behavior="padding" style={{ position: "absolute", bottom: 0, start: 0, end: 0 }}>
          <Gradient colors={["transparent", "rgba(0,0,0,0.72)"]} horizontal={false} style={{ paddingHorizontal: S(1.5), paddingTop: S(3), paddingBottom: bottomInset + S(1.5), gap: S(1) }}>
            {giftFeed.map((g) => (
              <View key={g.id} style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(245,184,61,0.85)", borderRadius: R.pill, paddingHorizontal: S(1), paddingVertical: 3 }}>
                <Image source={{ uri: giftIcon(g.icon) }} style={{ width: 22, height: 22 }} contentFit="contain" />
                <Text style={{ color: "#2A1A00", fontFamily: FONT.bold, fontSize: 12 }}>{g.text}</Text>
              </View>
            ))}
            {shownPinned && (
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 6, backgroundColor: "rgba(245,179,1,0.22)", borderColor: "rgba(245,179,1,0.7)", borderWidth: 1, borderRadius: R.md, padding: S(1) }} accessibilityLabel={`${t("live.pinned")}: ${shownPinned.body}`}>
                <Icon name="pin" size={14} color={C.gold} />
                <Text style={{ flex: 1, color: WHITE, fontFamily: FONT.regular, fontSize: 13, textAlign: rtl ? "right" : "left" }}><Text style={{ fontFamily: FONT.bold, color: C.gold }}>{`${t("live.pinned")} · ${shownPinned.user.displayName}  `}</Text>{shownPinned.body}</Text>
                {canPin && <Pressable onPress={() => void pin(null)} accessibilityRole="button" accessibilityLabel={t("live.unpin")} hitSlop={8}><Icon name="x" size={14} color={WHITE} /></Pressable>}
              </View>
            )}
            <ScrollView ref={listRef} style={{ maxHeight: height * 0.3 }} contentContainerStyle={{ gap: 6 }} onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })} keyboardShouldPersistTaps="handled">
              {comments.length === 0 && joined ? <Text style={{ color: "#D8D2EA", fontFamily: FONT.regular, fontSize: 13 }}>{t("live.noComments")}</Text> : comments.map((c) => (
                <Pressable key={c.id} onLongPress={() => setCmtMenu(c)} onPress={() => (canModerate || canPin) && setCmtMenu(c)} accessibilityHint={canModerate ? t("common.delete") : undefined}
                  style={{ alignSelf: "flex-start", maxWidth: "82%", flexDirection: "row", gap: 6, backgroundColor: c.highlight ? "rgba(245,179,1,0.34)" : "rgba(0,0,0,0.38)", borderWidth: c.highlight ? 1 : 0, borderColor: "rgba(245,179,1,0.8)", borderRadius: R.md, paddingHorizontal: S(1), paddingVertical: 5 }}>
                  <Avatar uri={c.user.avatarUrl} name={c.user.displayName} size={22} />
                  <Text style={{ flexShrink: 1, color: WHITE, fontFamily: FONT.regular, fontSize: 13, lineHeight: 19, textAlign: rtl ? "right" : "left" }}>
                    <Text style={{ fontFamily: FONT.bold, color: "#CDBBFF" }}>{c.user.displayName}</Text>
                    {c.role && c.role !== "viewer" ? <Text style={{ color: C.gold, fontFamily: FONT.semibold }}>{` · ${roleLabel(c.role)}`}</Text> : null}
                    {`  ${c.body}`}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            {invited && role === "invited" && (
              <View accessibilityRole="alert" style={{ backgroundColor: "rgba(118,82,214,0.92)", borderRadius: R.lg, padding: S(1.5), gap: S(1) }}>
                <Text style={{ color: WHITE, fontFamily: FONT.semibold, fontSize: 14 }}>{t("live.invitedAsGuest", { name: live.host.displayName })}</Text>
                <Row gap={1}>
                  <Button small kind="secondary" title={t("live.notNow")} onPress={() => setInvited(false)} />
                  <Button small kind="gold" icon="video" title={t("live.acceptGuest")} onPress={acceptGuest} />
                </Row>
              </View>
            )}
            {joined && (
              <Row gap={1}>
                <TextInput value={body} onChangeText={setBody} placeholder={t("live.comment")} placeholderTextColor="rgba(255,255,255,0.6)" maxLength={300} onSubmitEditing={send} returnKeyType="send" accessibilityLabel={t("live.comment")}
                  style={{ flex: 1, minWidth: 0, height: 44, borderRadius: R.pill, backgroundColor: "rgba(255,255,255,0.14)", paddingHorizontal: S(2), color: WHITE, fontFamily: FONT.regular, fontSize: 15, textAlign: rtl ? "right" : "left" }} />
                {body.trim() ? (
                  <Pressable onPress={send} accessibilityRole="button" accessibilityLabel={t("common.send")} hitSlop={6} style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: C.purple }}><Icon name="send" size={20} color={WHITE} flip={rtl} /></Pressable>
                ) : <>
                  {!isHost && live.allowGifts && <Pressable onPress={() => setSheet("gift")} accessibilityRole="button" accessibilityLabel={t("live.gifts")} hitSlop={6} style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(245,184,61,0.9)" }}><Icon name="gift" size={21} color="#2A1A00" /></Pressable>}
                  <Pressable onPress={like} accessibilityRole="button" accessibilityLabel={t("live.like")} hitSlop={6} style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,61,113,0.9)" }}><Icon name="heart" size={21} color={WHITE} fill /></Pressable>
                </>}
              </Row>
            )}
          </Gradient>
        </KeyboardAvoidingView>
      )}

      {sheet === "gift" && <GiftPicker receiverId={live.hostId} receiverName={live.host?.displayName} liveId={live.id} onClose={() => setSheet(null)} />}
      {sheet === "viewers" && <ViewersSheet people={people} onClose={() => setSheet(null)} onPick={(v) => { setSheet(null); setTimeout(() => setTarget(v), Platform.OS === "ios" ? 350 : 0); }} roleLabel={(r) => (r === "invited" ? t("live.guestInvited") : roleLabel(r))} />}
      {sheet === "invite" && <InviteSheet onClose={() => setSheet(null)} onInvite={(uid) => member(uid, "invite_private", t("live.inviteSent"))} />}
      <ActionSheet visible={!!target} onClose={() => setTarget(null)} title={target?.displayName} actions={viewerActions} />
      <ActionSheet visible={!!cmtMenu} onClose={() => setCmtMenu(null)} title={cmtMenu?.user.displayName} actions={commentActions} />
    </View>
  );
}

function GuestTile({ peer, person, mirror, onPress }: { peer: RtcPeer; person?: LiveHost | LiveViewer; mirror?: boolean; onPress: () => void }) {
  const { t } = useI18n();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${t("live.guest")}: ${person?.displayName ?? peer.name}`}
      style={{ width: 92, height: 128, borderRadius: R.md, overflow: "hidden", backgroundColor: "#16121F", alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: peer.speaking ? C.success : "rgba(255,255,255,0.25)" }}>
      {peer.camera ? <VideoSurface track={peer.camera} mirror={mirror} style={StyleSheet.absoluteFill} /> : <Avatar uri={person?.avatarUrl} name={person?.displayName ?? peer.name} size={48} />}
      <View style={{ position: "absolute", bottom: 4, start: 4, end: 4, flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: GLASS, borderRadius: R.pill, paddingHorizontal: 6, paddingVertical: 2 }}>
        {!peer.micOn && <Icon name="mic-off" size={11} color={WHITE} />}
        <Text numberOfLines={1} style={{ flex: 1, color: WHITE, fontSize: 11, fontFamily: FONT.medium }}>{peer.isLocal ? t("rtc.you") : person?.displayName ?? peer.name}</Text>
      </View>
    </Pressable>
  );
}

function FloatingHeart({ x, onDone }: { x: number; onDone: () => void }) {
  return <FloatUp distance={240} duration={2200} style={{ bottom: 0, end: x }} onDone={onDone}><Text style={{ fontSize: 30 }}>❤️</Text></FloatUp>;
}

/** قائمة المشاهدين للمضيف والمشرفين؛ النقر على مشاهد يفتح الإجراءات المسموحة له */
function ViewersSheet({ people, onClose, onPick, roleLabel }: { people: LiveViewer[]; onClose: () => void; onPick: (v: LiveViewer) => void; roleLabel: (r: string) => string }) {
  const { t } = useI18n();
  return (
    <Sheet title={`${t("live.viewersList")} · ${people.length}`} onClose={onClose}>
      {people.length === 0 ? <Txt variant="muted">{t("live.noViewers")}</Txt> : people.map((v) => (
        <Pressable key={v.id} onPress={() => onPick(v)} accessibilityRole="button" accessibilityLabel={v.displayName}>
          <Row gap={1.25}>
            <Avatar uri={v.avatarUrl} name={v.displayName} size={40} />
            <View style={{ flex: 1 }}><Txt variant="bold" numberOfLines={1}>{v.displayName}</Txt><Txt variant="faint" numberOfLines={1}>@{v.username}{roleLabel(v.role) ? ` · ${roleLabel(v.role)}` : ""}</Txt></View>
            <Icon name="more" size={20} color={C.muted} />
          </Row>
        </Pressable>
      ))}
    </Sheet>
  );
}

/** دعوة مستخدمين إلى بث خاص (يصلهم إشعار) */
function InviteSheet({ onClose, onInvite }: { onClose: () => void; onInvite: (userId: string) => Promise<boolean> }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<LiveHost[]>([]);
  const [sent, setSent] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (q.trim().length < 2) return;
    const c = new AbortController();
    const h = setTimeout(() => api<{ items: LiveHost[] }>("/search/users", { query: { q: q.trim(), limit: 8 }, signal: c.signal }).then((r) => setItems(r.items), () => {}), 250);
    return () => { clearTimeout(h); c.abort(); };
  }, [q]);
  return (
    <Sheet title={t("live.invite")} onClose={onClose}>
      <Field label={t("rooms.inviteUser")} value={q} onChangeText={setQ} autoCapitalize="none" autoFocus icon="search" />
      {q.trim().length >= 2 && items.map((u) => (
        <Row key={u.id} gap={1.25}>
          <Avatar uri={u.avatarUrl} name={u.displayName} size={40} />
          <View style={{ flex: 1 }}><Txt variant="bold" numberOfLines={1}>{u.displayName}</Txt><Txt variant="faint">@{u.username}</Txt></View>
          <Button small title={sent.has(u.id) ? "✓" : t("live.invite")} disabled={sent.has(u.id)} onPress={async () => { if (await onInvite(u.id)) setSent((x) => new Set(x).add(u.id)); }} />
        </Row>
      ))}
    </Sheet>
  );
}
