/**
 * لوحة المباراة الموحّدة في التطبيق (نفس منطق الويب): شريط المقاعد (لاعبون، ذكاء اصطناعي، فرق، انقطاع، بديل)،
 * سطر الحالة، ولوحة اللعبة نفسها. الحركة تُرسل بمعرّف فريد ورقم الحالة التي بُنيت عليها، والخادم وحده يحكم بصحتها.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { api, ApiError, isTransientError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { confirmAction } from "../../lib/confirm";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { getSocket } from "../../lib/realtime";
import { newMoveId, secondsLeft, seatsOf, useLocalized, useNow, type Loc, type MatchView } from "../../lib/games";
import { C, F, FONT, R, S, hexA } from "../../lib/theme";
import { Avatar, Button, Card, ErrorState, Loading, Notice, Row, Txt, useToast } from "../ui";
import { Icon } from "../Icon";
import { ChessBoard, type ChessView } from "./ChessBoard";
import { DominoTable, type DominoView } from "./DominoTable";
import { LudoBoard, type LudoView } from "./LudoBoard";
import { LUDO_COLORS } from "../../lib/ludo-geom";
import { Pill } from "./Pill";
import { ReportQuestion } from "./Quiz";

/** الألعاب المتزامنة: كل اللاعبين يتحركون معاً، فلا يُرسل رقم الحالة مع الحركة */
export const PARTY = new Set(["quiz", "reflex"]);
/** النسخة الأحدث تفوز: رقم الحركة أولاً، ثم ساعة الخادم (مراحل الاختبار تتقدم بلا حركة) */
const newer = (a: MatchView, b: MatchView) => a.moveSeq > b.moveSeq || (a.moveSeq === b.moveSeq && (a.state?.now ?? 0) >= (b.state?.now ?? 0));
const now0 = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
/** react-native-web يؤخر onPressIn بـ50ms ويُسقطه في النقرات الأسرع من ذلك؛ على الهاتف لا تأخير أصلاً */
const NO_PRESS_DELAY = (Platform.OS === "web" ? { delayPressIn: 0 } : {}) as object;

export type MatchHandle = ReturnType<typeof useMatch>;
/** فرق ساعة الخادم عن ساعة الجهاز من نسخة أحدث مما سبق (null إن لم تكن أحدث) */
const freshOffset = (v: MatchView, last: { current: number }) => {
  const n = v.state?.now;
  if (typeof n !== "number" || n <= last.current) return null;
  last.current = n;
  return n - Date.now();
};

/**
 * حالة مباراة حية: تُحمّل من الخادم، وتُحدَّث لحظياً (نسخة اللاعب الخاصة أو نسخة المشاهد)،
 * وتُعاد قراءتها بعد عودة الاتصال (ومنها العودة من الخلفية). roomId: المشاهدة عبر قناة الغرفة.
 */
export function useMatch(id: string | null, opts: { roomId?: string | null; initial?: MatchView | null } = {}) {
  const { t } = useI18n();
  const toast = useToast();
  const [view, setView] = useState<MatchView | null>(opts.initial && opts.initial.id === id ? opts.initial : null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const cur = useRef(view);
  useEffect(() => { cur.current = view; }, [view]);
  // فرق ساعة الخادم عن ساعة الجهاز (مراحل الاختبار ومهل السباق تُحسب بساعة الخادم)، يُقاس عند وصول كل نسخة أحدث
  const lastNow = useRef<number>(opts.initial?.state?.now ?? 0);
  const [clockOff, setClockOff] = useState(() => (typeof opts.initial?.state?.now === "number" ? opts.initial.state.now - Date.now() : 0));
  const offer = useCallback((v: MatchView | null | undefined, spectatorCopy = false) => {
    if (!v || v.id !== id) return;
    const o = freshOffset(v, lastNow);
    if (o !== null) setClockOff(o);
    setView((prev) => {
      if (!prev || prev.id !== v.id) return v;
      // نسخة المشاهد لا تحل محل نسخة اللاعب التي تحمل قطعه الخاصة
      if (spectatorCopy && prev.mySeat !== null) return prev;
      return newer(v, prev) ? v : prev;
    });
  }, [id]);
  const reload = useCallback(async () => {
    if (!id) return;
    try {
      const v = await api<MatchView>(`/game-sessions/${id}`);
      setError(null);
      const o = freshOffset(v, lastNow);
      if (o !== null) setClockOff(o);
      setView((prev) => (!prev || prev.id !== v.id || prev.mySeat !== v.mySeat || newer(v, prev) ? v : prev));
    } catch (e) { if (!cur.current) setError(e); }
  }, [id]);

  // مباراة أخرى (الغرفة بدأت التالية): تُستبدل النسخة المعروضة أثناء العرض نفسه ثم تُقرأ من الخادم
  const [shownId, setShownId] = useState(id);
  if (shownId !== id) {
    setShownId(id);
    setError(null);
    setView(view && view.id === id ? view : opts.initial && opts.initial.id === id ? opts.initial : null);
  }
  useEffect(() => { void reload(); }, [reload]);

  useEffect(() => {
    const so = getSocket();
    if (!so || !id) return;
    const own = (v: MatchView) => offer(v);
    const watch = (v: MatchView) => offer(v, true);
    const seat = (p: { sessionId?: string }) => { if (p?.sessionId === id) void reload(); };
    const back = () => { void reload(); };
    so.on("game:update", own);
    so.on("groom:match", watch);
    so.on("voice:game", watch);
    so.on("game:seat", seat);
    so.on("connect", back);
    return () => { so.off("game:update", own); so.off("groom:match", watch); so.off("voice:game", watch); so.off("game:seat", seat); so.off("connect", back); };
  }, [id, offer, reload]);

  // خارج الغرف: من ليس صاحب مقعد يتابع اللوحة بالاشتراك فيها (داخل الغرفة تصل عبر قناة الغرفة)
  const follow = !!view && view.mySeat === null && !opts.roomId && !view.voiceRoomId;
  useEffect(() => {
    const so = getSocket();
    if (!so || !id || !follow) return;
    const join = () => { so.emit("game:watch", { sessionId: id }, () => {}); };
    join();
    so.on("connect", join);
    return () => { so.off("connect", join); so.emit("game:unwatch", { sessionId: id }); };
  }, [id, follow]);

  const move = useCallback(async (m: Record<string, unknown>) => {
    const v = cur.current;
    if (!v || !id) return false;
    setBusy(true);
    const body = { ...m, clientMoveId: newMoveId(), ...(PARTY.has(v.game) ? {} : { seq: v.moveSeq }) };
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          const r = await api<{ session: MatchView }>(`/game-sessions/${id}/move`, { body });
          offer(r.session);
          return true;
        } catch (e) {
          // انقطاع الشبكة: نعيد الإرسال بالمعرّف نفسه، والخادم يتجاهلها إن كانت قد وصلت
          if (isTransientError(e) && attempt < 2) { await new Promise((r) => setTimeout(r, 800 * (attempt + 1))); continue; }
          throw e;
        }
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "stale_move") await reload();
      toast(errorText(e, t));
      return false;
    } finally { setBusy(false); }
  }, [id, offer, reload, t, toast]);

  const act = useCallback(async (path: "accept" | "resign" | "reclaim") => {
    if (!id) return;
    setBusy(true);
    try { const r = await api<{ session: MatchView }>(`/game-sessions/${id}/${path}`, { body: {} }); offer(r.session); if (path === "reclaim") await reload(); }
    catch (e) { toast(errorText(e, t)); }
    finally { setBusy(false); }
  }, [id, offer, reload, t, toast]);

  return { view, error, busy, reload, move, act, clockOff };
}

/** شريط تنبيه بأزرار (بديل، ذكاء اصطناعي مكانك، دعوة، طلب شريك) */
export function ActionBar({ text, tone = "info", children }: { text: string; tone?: "info" | "success" | "error"; children?: ReactNode }) {
  const color = tone === "success" ? C.success : tone === "error" ? C.danger : C.blue;
  return (
    <View style={{ borderRadius: R.md, padding: S(1.5), gap: S(1), backgroundColor: hexA(color, 0.12), borderWidth: 1, borderColor: hexA(color, 0.4) }}>
      <Txt variant="small">{text}</Txt>
      {children ? <Row gap={1} style={{ flexWrap: "wrap" }}>{children}</Row> : null}
    </View>
  );
}

/** اللوحة كاملة لمباراة محمّلة بـ useMatch */
export function MatchBoard({ m, names, canResign = true }: { m: MatchHandle; names?: Map<string, string>; canResign?: boolean }) {
  const { t } = useI18n();
  const { user } = useAuth();
  if (!m.view && m.error) return <ErrorState error={m.error} onRetry={m.reload} />;
  if (!m.view) return <Loading />;
  const v = m.view;
  if (v.state === null) return <Notice kind="info" text={t("gr.boardHidden")} />;
  const mineOwned = v.players.find((p) => p.id === user?.id) ?? null;
  const live = v.status === "playing";
  const nameOf = (uid: string | null) => (uid ? names?.get(uid) ?? v.players.find((p) => p.id === uid)?.displayName ?? "" : "");
  const controlled = v.mySeat !== null ? v.players.find((p) => p.seat === v.mySeat) ?? null : null;
  const leaveLabel = PARTY.has(v.game) ? t("gr.leaveMatch") : t("games.resign");
  const resign = async () => { if (await confirmAction(leaveLabel, "", leaveLabel, t("common.cancel"))) void m.act("resign"); };
  return (
    <View style={{ gap: S(1.5) }}>
      <SeatBar v={v} names={names} />
      <StatusLine v={v} />
      {live && mineOwned?.controllerId && mineOwned.controllerId !== user?.id && (
        <ActionBar text={t("gr.subPlaying", { name: nameOf(mineOwned.controllerId) })}><Button small title={t("gr.reclaim")} disabled={m.busy} onPress={() => m.act("reclaim")} /></ActionBar>
      )}
      {live && mineOwned?.aiTakeover && !mineOwned.controllerId && (
        <ActionBar text={t("gr.aiForYou")}><Button small title={t("gr.reclaim")} disabled={m.busy} onPress={() => m.act("reclaim")} /></ActionBar>
      )}
      {live && controlled && controlled.id !== user?.id && <Notice kind="info" text={t("gr.playingAsSub", { name: controlled.displayName })} />}
      {v.status === "waiting" && mineOwned?.state === "invited" && <Button title={t("games.accept")} loading={m.busy} onPress={() => m.act("accept")} />}
      <GameSurface m={m} />
      {canResign && (live || v.status === "waiting") && mineOwned && (
        <Button kind="ghost" small title={leaveLabel} disabled={m.busy} onPress={resign} style={{ alignSelf: "center" }} />
      )}
    </View>
  );
}

function SeatBar({ v, names }: { v: MatchView; names?: Map<string, string> }) {
  const { t } = useI18n();
  const now = useNow(500);
  const st = v.state ?? {};
  const live = v.status === "playing";
  const seats = seatsOf(v);
  const scoreOf = (seat: number): string | null => {
    if (v.game === "quiz") return t("gr.pts", { n: st.scores?.[seat] ?? 0 });
    if (v.game === "reflex") { const r = st.results?.[seat] ?? (seat === v.mySeat ? st.mine : null); return r ? t("gr.pts", { n: r.score }) : st.submitted?.includes(seat) ? "✓" : null; }
    if (v.game === "domino" && Array.isArray(st.handCounts)) return t("games.domino.tiles", { n: st.handCounts[seat] ?? 0 });
    if (v.game === "ludo" && Array.isArray(st.tokens)) return t("games.ludo.homeCount", { n: (st.tokens[seat] ?? []).filter((p: number) => p >= 56).length });
    if (v.game === "chess") return seat === 0 ? t("games.chess.white") : t("games.chess.black");
    if (v.game === "tictactoe") return seat === 0 ? "X" : "O";
    return null;
  };
  return (
    <Card padded={false} style={{ padding: S(1), flexDirection: "row", flexWrap: "wrap", gap: S(1) }}>
      {seats.map(({ seat, player, ai }) => {
        const turn = live && !PARTY.has(v.game) && st.turn === seat;
        const out = !!st.out?.includes(seat);
        const away = !!player && live && !player.online && !player.controllerId && !player.aiTakeover && !out;
        const left = secondsLeft(player?.absentDeadline, now);
        const team = v.mode === "2v2" ? seat % 2 : null;
        const name = player ? player.displayName : t("gr.aiPlayer", { level: t(`gr.levels.${ai?.level ?? "medium"}`) });
        const score = scoreOf(seat);
        return (
          <View key={seat} style={{ flexGrow: 1, flexBasis: "42%", minWidth: 0, flexDirection: "row", alignItems: "center", gap: S(1), padding: S(0.75), borderRadius: R.md, borderWidth: 2, borderColor: turn ? C.violet : "transparent", opacity: out ? 0.5 : 1 }}>
            {player ? <Avatar uri={player.avatarUrl} name={player.displayName} size={36} online={player.online} />
              : <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: C.purpleSoft, alignItems: "center", justifyContent: "center" }}><Icon name="spark" size={18} color={C.violet} /></View>}
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Txt variant="bold" numberOfLines={1} style={{ fontSize: F.sm }}>{name}{seat === v.mySeat ? ` · ${t("gr.you")}` : ""}</Txt>
              <Row gap={0.5} style={{ flexWrap: "wrap" }}>
                {v.game === "connect4" && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: seat === 0 ? C.purple : C.blue }} />}
                {v.game === "ludo" && Array.isArray(st.colors) && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: LUDO_COLORS[st.colors[seat] ?? 0].main }} />}
                {score ? <Txt variant="faint">{score}</Txt> : null}
                {team !== null && <Pill tone={team === 0 ? "purple" : "blue"} text={t("gr.teamN", { n: team + 1 })} />}
                {player?.controllerId && <Pill tone="gold" text={`${t("gr.subFor", { name: player.displayName })}${names?.get(player.controllerId) ? ` · ${names.get(player.controllerId)}` : ""}`} />}
                {player?.aiTakeover && <Pill tone="gold" text={t("gr.aiPlaying")} />}
                {away && <Pill tone="danger" text={`${t("gr.disconnected")}${left !== null ? ` · ${t("gr.returnsIn", { s: left })}` : ""}`} />}
                {out && <Pill text={t("gr.out")} />}
                {player?.result && v.status === "finished" && <Pill tone={player.result === "win" ? "success" : player.result === "loss" ? "danger" : "default"} text={player.result === "win" ? t("games.won") : player.result === "loss" ? t("games.lost") : t("games.draw")} />}
              </Row>
            </View>
          </View>
        );
      })}
    </Card>
  );
}

function StatusLine({ v }: { v: MatchView }) {
  const { t } = useI18n();
  const st = v.state ?? {};
  const over = v.status === "finished" || v.status === "abandoned";
  const seats = seatsOf(v);
  const nameAt = (seat: number) => { const s = seats[seat]; return s?.player?.displayName ?? (s?.ai ? t("gr.aiPlayer", { level: t(`gr.levels.${s.ai.level}`) }) : ""); };
  const winners: number[] = Array.isArray(st.winners) ? st.winners : st.winnerSeat !== null && st.winnerSeat !== undefined ? [st.winnerSeat] : [];
  let text: string;
  if (v.status === "abandoned") text = t("games.status.abandoned");
  else if (over) {
    if (st.draw || winners.length === 0) text = t("games.draw");
    else if (v.mode === "2v2") text = t("gr.teamWon", { n: (winners[0] % 2) + 1 });
    else if (v.mySeat !== null) text = winners.includes(v.mySeat) ? t("games.won") : t("games.lost");
    else text = t("games.winnerIs", { name: winners.map(nameAt).join("، ") });
    const reason = st.reason && st.reason !== "domino" && st.reason !== "finished" ? (v.game === "chess" ? t(`games.chess.${st.reason}`) : v.game === "domino" ? t(`games.domino.${st.reason}`) : "") : "";
    if (reason && !reason.startsWith("games.")) text += ` · ${reason}`;
  } else if (v.status === "waiting") text = t("games.waiting");
  else if (v.pausedAt) text = t("gr.paused");
  else if (PARTY.has(v.game)) text = v.mySeat !== null ? t("gr.matchStarted") : t("gr.spectating");
  else if (v.mySeat === null) text = t("games.turnOf", { name: nameAt(st.turn) });
  else text = st.turn === v.mySeat ? t("games.yourTurn") : t("games.turnOf", { name: nameAt(st.turn) });
  if (v.game === "chess" && st.check && !over) text += ` · ${t("games.chess.check")}`;
  const mine = v.mySeat !== null && v.status === "playing" && !PARTY.has(v.game) && st.turn === v.mySeat && !v.pausedAt;
  const won = over && v.mySeat !== null && winners.includes(v.mySeat) && !st.draw;
  const color = mine || won ? C.success : C.blue;
  return (
    <View role="status" accessibilityLiveRegion="polite" style={{ borderRadius: R.md, paddingVertical: S(1.25), paddingHorizontal: S(1.5), backgroundColor: hexA(color, 0.12), borderWidth: 1, borderColor: hexA(color, 0.4) }}>
      <Txt variant="bold" style={{ textAlign: "center" }}>{text}</Txt>
    </View>
  );
}

function GameSurface({ m }: { m: MatchHandle }) {
  const [w, setW] = useState(0);
  const v = m.view!;
  const st = v.state;
  const myTurn = v.status === "playing" && !v.pausedAt && v.mySeat !== null && st.turn === v.mySeat;
  const can = myTurn && !m.busy;
  if (v.game === "quiz") return <QuizBoard m={m} />;
  if (v.game === "reflex") return <ReflexRace m={m} />;
  if (v.status === "waiting") return null;
  const measure = (child: ReactNode) => <View onLayout={(e) => setW(Math.round(e.nativeEvent.layout.width))}>{w > 0 ? child : null}</View>;
  if (v.game === "chess") return measure(<ChessBoard state={st as ChessView} seat={v.mySeat ?? 0} canMove={can} maxWidth={w} onMove={(x) => void m.move(x)} />);
  if (v.game === "domino") {
    const seatNames = seatsOf(v).map((s) => s.player?.displayName ?? (s.ai ? `AI ${s.seat + 1}` : ""));
    return <DominoTable state={st as DominoView} seat={v.mySeat ?? 0} spectator={v.mySeat === null} canMove={can} names={seatNames} teams={v.mode === "2v2"} onMove={(x) => void m.move(x)} />;
  }
  if (v.game === "ludo") {
    const seatNames = seatsOf(v).map((s) => s.player?.displayName ?? (s.ai ? `AI ${s.seat + 1}` : ""));
    return measure(<LudoBoard state={st as LudoView} seat={v.mySeat ?? 0} spectator={v.mySeat === null} canMove={can} names={seatNames} width={w} onMove={(x) => void m.move(x)} />);
  }
  const c4 = v.game === "connect4";
  const cols = c4 ? 7 : 3;
  const board: (number | null)[] = st.board ?? [];
  const cell = Math.max(24, Math.min((Math.min(w, 480) - (cols - 1) * 6) / cols, c4 ? 56 : 96));
  return measure(
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, width: cols * cell + (cols - 1) * 6, alignSelf: "center", direction: "ltr" }}>
      {board.map((x, i) => (
        <Pressable key={i} accessibilityRole="button" accessibilityLabel={`${i}`} disabled={!can || (c4 ? board[i % 7] !== null : x !== null)}
          onPress={() => void m.move(c4 ? { column: i % 7 } : { cell: i })}
          style={({ pressed }) => ({ width: cell, height: cell, borderRadius: R.md, backgroundColor: pressed ? C.surface3 : C.surface2, borderWidth: 1, borderColor: C.border, alignItems: "center", justifyContent: "center" })}>
          {x !== null && (c4
            ? <View style={{ width: cell * 0.7, height: cell * 0.7, borderRadius: cell, backgroundColor: x === 0 ? C.purple : C.blue }} />
            : <Text style={{ fontFamily: FONT.bold, fontSize: cell * 0.45, lineHeight: cell * 0.6, color: x === 0 ? C.violet : C.blue }}>{x === 0 ? "X" : "O"}</Text>)}
        </Pressable>
      ))}
    </View>,
  );
}

/** الوقت الآن بساعة الخادم: كل نسخة من الاختبار وسباق ردّة الفعل تحمل now من الخادم، وuseMatch يحفظ الفرق */
const useServerNow = (m: MatchHandle) => useNow(200) + m.clockOff;

function Ranking({ rows }: { rows: { key: number; name: string; value: string; extra?: string }[] }) {
  return (
    <Card style={{ gap: 4 }}>
      {rows.map((r) => (
        <Row key={r.key} style={{ justifyContent: "space-between" }}>
          <Txt variant="small" style={{ flex: 1 }} numberOfLines={1}>{r.name}</Txt>
          {r.extra ? <Txt variant="faint" style={{ direction: "ltr" }}>{r.extra}</Txt> : null}
          <Txt variant="bold" style={{ fontSize: F.sm }}>{r.value}</Txt>
        </Row>
      ))}
    </Card>
  );
}

function QuizBoard({ m }: { m: MatchHandle }) {
  const { t } = useI18n();
  const L = useLocalized();
  const v = m.view!;
  const st = v.state;
  const now = useServerNow(m);
  const seats = seatsOf(v);
  const nameAt = (seat: number) => seats[seat]?.player?.displayName ?? t("gr.aiPlayer", { level: t(`gr.levels.${seats[seat]?.ai?.level ?? "medium"}`) });
  const active = seats.filter((s) => !st.out?.includes(s.seat)).length;
  if (v.status === "waiting") return null;
  const ranking = [...seats].sort((a, b) => (st.scores?.[b.seat] ?? 0) - (st.scores?.[a.seat] ?? 0));
  if (st.phase === "done" || v.status === "finished") {
    return (
      <View style={{ gap: S(1) }}>
        <Txt variant="bold">{t("gr.final")}</Txt>
        <Ranking rows={ranking.map((s, i) => ({ key: s.seat, name: `#${i + 1} ${nameAt(s.seat)}`, value: t("gr.pts", { n: st.scores?.[s.seat] ?? 0 }) }))} />
      </View>
    );
  }
  const q = st.question as { id?: string | null; type?: "mcq" | "tf" | "riddle"; difficulty?: string | null; q: Loc; a: Loc[]; c: number | null } | null;
  const open = st.phase === "question";
  // قبل بداية السؤال مهلة قراءة قصيرة: الإجابة تُفتح عند qStart بتوقيت الخادم
  const ready = open && now >= (st.qStart ?? 0);
  const left = ready ? Math.max(0, st.deadline - now) : 0;
  const tf = q?.a.length === 2;
  const pct = ready ? Math.min(100, (left / st.timeMs) * 100) : 0;
  const mine = st.mine as { c: number; pts: number | null } | null;
  const player = v.mySeat !== null && !st.out?.includes(v.mySeat);
  return (
    <View style={{ gap: S(1.5) }}>
      <Row style={{ justifyContent: "space-between" }}>
        <Txt variant="bold">{t("gr.question", { n: st.idx + 1, total: st.total })}</Txt>
        {open && (ready ? <Pill tone="purple" text={t("gr.secs", { s: Math.ceil(left / 1000) })} />
          : <Pill text={`${t("gr.getReady")} ${Math.max(1, Math.ceil(((st.qStart ?? now) - now) / 1000))}`} />)}
      </Row>
      {ready && <View style={{ height: 6, borderRadius: 3, backgroundColor: C.surface2, overflow: "hidden" }}><View style={{ width: `${pct}%`, height: "100%", backgroundColor: C.violet }} /></View>}
      {q && (
        <Card style={{ gap: S(1) }}>
          {(q.type && q.type !== "mcq") || q.difficulty ? <Row gap={0.75}>
            {q.type && q.type !== "mcq" && <Pill tone="gold" text={t(`quiz.types.${q.type}`)} />}
            {q.difficulty && <Pill text={t(`quiz.d.${q.difficulty}`)} />}
          </Row> : null}
          <Txt variant="title">{L(q.q)}</Txt>
        </Card>
      )}
      {q && (
        <View style={tf ? { flexDirection: "row", gap: S(1) } : { gap: S(1) }}>
          {q.a.map((a, i) => {
            const picked = mine?.c === i;
            const correct = !open && q.c === i;
            const wrong = !open && picked && q.c !== i;
            const tone = correct ? C.success : wrong ? C.danger : picked ? C.violet : null;
            const off = !ready || !player || !!mine || m.busy;
            return (
              <Pressable key={i} accessibilityRole="button" accessibilityState={{ disabled: off, selected: picked }} disabled={off} onPress={() => void m.move({ action: "answer", choice: i })}
                style={({ pressed }) => ({ minHeight: tf ? 72 : 52, flex: tf ? 1 : undefined, alignItems: tf ? "center" : undefined, justifyContent: "center", paddingHorizontal: S(2), paddingVertical: S(1.25), borderRadius: R.md, borderWidth: 1.5, borderColor: tone ?? C.border, backgroundColor: tone ? hexA(tone, 0.14) : pressed ? C.surface3 : C.surface2 })}>
                <Txt variant="bold">{L(a)}</Txt>
              </Pressable>
            );
          })}
        </View>
      )}
      {open ? <Txt variant="muted" style={{ textAlign: "center" }}>{mine ? `${t("gr.waitAnswers")} ` : ""}{t("gr.answered", { n: st.answered?.length ?? 0, total: active })}</Txt>
        : player ? <Notice kind={mine?.pts ? "success" : "error"} text={mine ? (mine.pts ? t("gr.correct", { n: mine.pts }) : t("gr.wrong")) : t("gr.noAnswer")} /> : null}
      {!open && player && q?.id ? <ReportQuestion key={q.id} id={q.id} /> : null}
      <Ranking rows={ranking.map((s) => ({ key: s.seat, name: `${nameAt(s.seat)}${st.answered?.includes(s.seat) && open ? " ✓" : ""}`, value: String(st.scores?.[s.seat] ?? 0) }))} />
    </View>
  );
}

/** سباق ردّة الفعل: كل لاعب يلعب جولاته الخمس على جهازه ثم يرسل الأزمنة، والخادم يتحقق ويحسب النقاط */
function ReflexRace({ m }: { m: MatchHandle }) {
  const { t } = useI18n();
  const v = m.view!;
  const st = v.state;
  const now = useServerNow(m);
  const [phase, setPhase] = useState<"idle" | "wait" | "go" | "sending">("idle");
  const [times, setTimes] = useState<number[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const goAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const seats = seatsOf(v);
  const nameAt = (seat: number) => seats[seat]?.player?.displayName ?? t("gr.aiPlayer", { level: t(`gr.levels.${seats[seat]?.ai?.level ?? "medium"}`) });
  const player = v.mySeat !== null && !st.out?.includes(v.mySeat);
  const sent = !!st.mine || (v.mySeat !== null && st.submitted?.includes(v.mySeat));
  const done = st.phase === "done" || v.status === "finished";
  const arm = () => { setPhase("wait"); timer.current = setTimeout(() => { goAt.current = now0(); setPhase("go"); }, 1500 + Math.random() * 2500); };
  const submit = async (all: number[]) => {
    setPhase("sending");
    const ok = await m.move({ action: "submit", rounds: all });
    if (!ok) { setTimes([]); setPhase("idle"); }
  };
  const tap = () => {
    if (phase === "wait") {
      if (timer.current) clearTimeout(timer.current);
      const n = [...times, 0];
      setTimes(n); setMsg(t("games.tooSoon"));
      if (n.length >= 5) void submit(n); else arm();
      return;
    }
    if (phase !== "go") return;
    // أسرع من 100 مللي ثانية مستحيل بشرياً ويرفضه الخادم: نعدّه ضغطاً مبكراً
    const ms = Math.round(now0() - goAt.current);
    const val = ms < 100 ? 0 : Math.min(5000, ms);
    const n = [...times, val];
    setTimes(n); setMsg(val ? `${val} ms` : t("games.tooSoon"));
    if (n.length >= 5) void submit(n); else arm();
  };
  if (done) {
    const res = (st.results ?? {}) as Record<string, { score: number; rounds: number[] }>;
    const ranking = [...seats].sort((a, b) => (res[b.seat]?.score ?? -1) - (res[a.seat]?.score ?? -1));
    return (
      <View style={{ gap: S(1) }}>
        <Txt variant="bold">{t("gr.final")}</Txt>
        <Ranking rows={ranking.map((s, i) => ({ key: s.seat, name: `#${i + 1} ${nameAt(s.seat)}`, extra: res[s.seat]?.rounds?.map((x) => (x ? `${x}` : "×")).join(" · "), value: t("gr.pts", { n: res[s.seat]?.score ?? 0 }) }))} />
      </View>
    );
  }
  if (v.status !== "playing") return null;
  const wait = (st.startAt ?? 0) - now;
  if (!player || sent) {
    return (
      <View style={{ gap: S(1) }}>
        <Txt variant="muted" style={{ textAlign: "center" }}>{t("gr.reflexRace")}</Txt>
        {sent && <Notice kind="success" text={`${t("gr.submitted")}${st.mine ? ` · ${t("gr.pts", { n: st.mine.score })}` : ""}`} />}
        <Ranking rows={seats.map((s) => ({ key: s.seat, name: nameAt(s.seat), value: st.submitted?.includes(s.seat) ? "✓" : "…" }))} />
      </View>
    );
  }
  if (phase === "idle") {
    return (
      <Card style={{ alignItems: "center", gap: S(1.5) }}>
        <Txt variant="muted" style={{ textAlign: "center" }}>{t("gr.reflexRace")} · {t("games.reflexHint")}</Txt>
        {wait > 0 ? <Txt variant="h2">{t("gr.getReady")} {Math.ceil(wait / 1000)}</Txt>
          : <Button title={t("gr.reflexStart")} onPress={() => { setTimes([]); setMsg(null); arm(); }} />}
      </Card>
    );
  }
  return (
    <Pressable {...NO_PRESS_DELAY} onPressIn={tap} disabled={phase === "sending"} accessibilityRole="button" accessibilityLabel={t("gr.reflexRace")}
      style={{ height: 220, borderRadius: R.lg, alignItems: "center", justifyContent: "center", gap: S(1), backgroundColor: phase === "go" ? C.success : C.surface2, borderWidth: 1, borderColor: C.border }}>
      <Txt variant="h1" style={{ textAlign: "center", color: phase === "go" ? "#fff" : C.text }}>{phase === "go" ? "!" : phase === "sending" ? "…" : "•••"}</Txt>
      <Txt variant="small" style={{ textAlign: "center", color: phase === "go" ? "#fff" : C.text }}>{t("gr.roundN", { n: Math.min(5, times.length + 1) })}{msg ? ` · ${msg}` : ""}</Txt>
    </Pressable>
  );
}
