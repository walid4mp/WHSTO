/**
 * لوحة المباراة الموحّدة لكل الألعاب: شريط المقاعد (لاعبون، ذكاء اصطناعي، فرق، انقطاع، بديل)، سطر الحالة،
 * ولوحة اللعبة نفسها. الحركة تُرسل بمعرّف فريد ورقم الحالة التي بُنيت عليها، والخادم وحده يحكم بصحتها.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, isTransientError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { errorText } from "../../lib/errors";
import { useI18n, useLocalized } from "../../lib/i18n";
import { getSocket } from "../../lib/realtime";
import { newMoveId, secondsLeft, seatsOf, useNow, type Loc, type MatchView } from "../../lib/games";
import { Avatar, ErrorState, Loading, useToast } from "../ui";
import { Icon } from "../Icon";
import { ReportQuestion } from "./Quiz";
import { ChessBoard, type ChessView } from "./ChessBoard";
import { DominoTable, type DominoView } from "./DominoTable";
import { LudoBoard, type LudoView } from "./LudoBoard";
import { LUDO_COLORS } from "../../lib/ludo-geom";

/** الألعاب المتزامنة: كل اللاعبين يتحركون معاً، فلا يُرسل رقم الحالة مع الحركة */
const PARTY = new Set(["quiz", "reflex"]);
/** النسخة الأحدث تفوز: رقم الحركة أولاً، ثم ساعة الخادم (مراحل الاختبار تتقدم بلا حركة) */
const newer = (a: MatchView, b: MatchView) => a.moveSeq > b.moveSeq || (a.moveSeq === b.moveSeq && (a.state?.now ?? 0) >= (b.state?.now ?? 0));

export type MatchHandle = ReturnType<typeof useMatch>;

/**
 * حالة مباراة حية: تُحمّل من الخادم، وتُحدَّث لحظياً (نسخة اللاعب الخاصة أو نسخة المشاهد)،
 * وتُعاد قراءتها بعد عودة الاتصال. roomId: المشاهدة عبر قناة الغرفة بدل متابعة المباراة منفردة.
 */
export function useMatch(id: string | null, opts: { roomId?: string | null; initial?: MatchView | null } = {}) {
  const { t } = useI18n();
  const toast = useToast();
  const [view, setView] = useState<MatchView | null>(opts.initial && opts.initial.id === id ? opts.initial : null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const cur = useRef(view);
  cur.current = view;
  const offer = useCallback((v: MatchView | null | undefined, spectatorCopy = false) => {
    if (!v || v.id !== id) return;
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
      setView((prev) => (!prev || prev.id !== v.id || prev.mySeat !== v.mySeat || newer(v, prev) ? v : prev));
    } catch (e) { if (!cur.current) setError(e); }
  }, [id]);

  useEffect(() => {
    setError(null);
    setView((p) => (p && p.id === id ? p : opts.initial && opts.initial.id === id ? opts.initial : null));
    void reload();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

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

  return { view, error, busy, reload, move, act };
}

/** اللوحة كاملة لمباراة محمّلة بـ useMatch */
export function MatchBoard({ m, names, canResign = true }: { m: MatchHandle; names?: Map<string, string>; canResign?: boolean }) {
  const { t } = useI18n();
  const { user } = useAuth();
  if (!m.view && m.error) return <ErrorState error={m.error} onRetry={m.reload} />;
  if (!m.view) return <Loading lines={2} />;
  const v = m.view;
  if (v.state === null) return <div className="alert alert-info">{t("gr.boardHidden")}</div>;
  const mineOwned = v.players.find((p) => p.id === user?.id) ?? null;
  const live = v.status === "playing";
  const nameOf = (uid: string | null) => (uid ? names?.get(uid) ?? v.players.find((p) => p.id === uid)?.displayName ?? "" : "");
  const controlled = v.mySeat !== null ? v.players.find((p) => p.seat === v.mySeat) ?? null : null;
  return (
    <div className="stack">
      <SeatBar v={v} names={names} />
      <StatusLine v={v} />
      {live && mineOwned && mineOwned.controllerId && mineOwned.controllerId !== user?.id && (
        <div className="alert alert-info row between"><span>{t("gr.subPlaying", { name: nameOf(mineOwned.controllerId) })}</span><button className="btn btn-primary btn-sm" disabled={m.busy} onClick={() => m.act("reclaim")}>{t("gr.reclaim")}</button></div>
      )}
      {live && mineOwned && mineOwned.aiTakeover && !mineOwned.controllerId && (
        <div className="alert alert-info row between"><span>{t("gr.aiForYou")}</span><button className="btn btn-primary btn-sm" disabled={m.busy} onClick={() => m.act("reclaim")}>{t("gr.reclaim")}</button></div>
      )}
      {live && controlled && controlled.id !== user?.id && <div className="alert alert-info">{t("gr.playingAsSub", { name: controlled.displayName })}</div>}
      {v.status === "waiting" && mineOwned?.state === "invited" && <button className="btn btn-primary" disabled={m.busy} onClick={() => m.act("accept")}>{t("games.accept")}</button>}
      <GameSurface m={m} />
      {canResign && (v.status === "playing" || v.status === "waiting") && mineOwned && (
        <button className="btn btn-ghost btn-sm" style={{ justifySelf: "center" }} disabled={m.busy} onClick={() => confirm(`${PARTY.has(v.game) ? t("gr.leaveMatch") : t("games.resign")}؟`) && m.act("resign")}>
          {PARTY.has(v.game) ? t("gr.leaveMatch") : t("games.resign")}
        </button>
      )}
    </div>
  );
}

function SeatBar({ v, names }: { v: MatchView; names?: Map<string, string> }) {
  const { t } = useI18n();
  const now = useNow(500);
  const st = v.state ?? {};
  const live = v.status === "playing";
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
    <div className="seat-bar card">
      {seatsOf(v).map(({ seat, player, ai }) => {
        const turn = live && !PARTY.has(v.game) && st.turn === seat;
        const away = !!player && live && !player.online && !player.controllerId && !player.aiTakeover && !st.out?.includes(seat);
        const left = secondsLeft(player?.absentDeadline, now);
        const team = v.mode === "2v2" ? seat % 2 : null;
        return (
          <div key={seat} className={`seat ${turn ? "turn-on" : ""} ${st.out?.includes(seat) ? "seat-out" : ""}`}>
            {player ? <Avatar src={player.avatarUrl} name={player.displayName} size={36} online={player.online} /> : <span className="avatar avatar-initial" style={{ width: 36, height: 36 }}><Icon name="spark" size={18} /></span>}
            <div className="grow" style={{ minWidth: 0 }}>
              <b className="small ellipsis" style={{ display: "block" }}>{player ? player.displayName : t("gr.aiPlayer", { level: t(`gr.levels.${ai?.level ?? "medium"}`) })}{seat === v.mySeat && <span className="faint"> · {t("gr.you")}</span>}</b>
              <div className="xs muted row" style={{ gap: 4, flexWrap: "wrap" }}>
                {v.game === "connect4" && <span className={`disc s${seat}`} style={{ width: 10, height: 10, display: "inline-block" }} />}
                {v.game === "ludo" && Array.isArray(st.colors) && <span style={{ width: 10, height: 10, borderRadius: 5, display: "inline-block", background: LUDO_COLORS[st.colors[seat] ?? 0].main }} />}
                {scoreOf(seat) && <span>{scoreOf(seat)}</span>}
                {team !== null && <span className={`badge ${team === 0 ? "badge-purple" : "badge-blue"}`}>{t("gr.teamN", { n: team + 1 })}</span>}
                {player?.controllerId && <span className="badge badge-gold">{t("gr.subFor", { name: player.displayName })}{names?.get(player.controllerId) ? ` · ${names.get(player.controllerId)}` : ""}</span>}
                {player?.aiTakeover && <span className="badge badge-warning">{t("gr.aiPlaying")}</span>}
                {away && <span className="badge badge-danger">{t("gr.disconnected")}{left !== null ? ` · ${t("gr.returnsIn", { s: left })}` : ""}</span>}
                {st.out?.includes(seat) && <span className="badge">{t("gr.out")}</span>}
                {player?.result && v.status === "finished" && <span className={`badge ${player.result === "win" ? "badge-success" : player.result === "loss" ? "badge-danger" : ""}`}>{player.result === "win" ? t("games.won") : player.result === "loss" ? t("games.lost") : t("games.draw")}</span>}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function StatusLine({ v }: { v: MatchView }) {
  const { t } = useI18n();
  const st = v.state ?? {};
  const over = v.status === "finished" || v.status === "abandoned";
  const seats = seatsOf(v);
  const nameAt = (seat: number) => { const s = seats[seat]; return s?.player?.displayName ?? (s?.ai ? t("gr.aiPlayer", { level: t(`gr.levels.${s.ai.level}`) }) : ""); };
  let text: string;
  if (v.status === "abandoned") text = t("games.status.abandoned");
  else if (over) {
    const winners: number[] = Array.isArray(st.winners) ? st.winners : st.winnerSeat !== null && st.winnerSeat !== undefined ? [st.winnerSeat] : [];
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
  const mine = v.mySeat !== null && v.status === "playing" && !PARTY.has(v.game) && st.turn === v.mySeat && !v.pausedAt;
  return (
    <div className={`alert ${mine ? "alert-success" : "alert-info"}`} role="status">
      {text}{v.game === "chess" && st.check && !over && ` · ${t("games.chess.check")}`}
    </div>
  );
}

function GameSurface({ m }: { m: MatchHandle }) {
  const v = m.view!;
  const st = v.state;
  const myTurn = v.status === "playing" && !v.pausedAt && v.mySeat !== null && st.turn === v.mySeat;
  const can = myTurn && !m.busy;
  if (v.game === "quiz") return <QuizBoard m={m} />;
  if (v.game === "reflex") return <ReflexRace m={m} />;
  if (v.status === "waiting") return null;
  if (v.game === "chess") return <ChessBoard state={st as ChessView} seat={v.mySeat ?? 0} canMove={can} onMove={(x) => void m.move(x)} />;
  if (v.game === "domino") {
    const seatNames = seatsOf(v).map((s) => s.player?.displayName ?? (s.ai ? `AI ${s.seat + 1}` : ""));
    return <DominoTable state={st as DominoView} seat={v.mySeat ?? 0} spectator={v.mySeat === null} canMove={can} names={seatNames} teams={v.mode === "2v2"} onMove={(x) => void m.move(x)} />;
  }
  if (v.game === "ludo") {
    const seatNames = seatsOf(v).map((s) => s.player?.displayName ?? (s.ai ? `AI ${s.seat + 1}` : ""));
    return <LudoBoard state={st as LudoView} seat={v.mySeat ?? 0} spectator={v.mySeat === null} canMove={can} names={seatNames} onMove={(x) => void m.move(x)} />;
  }
  const c4 = v.game === "connect4";
  const board: Array<number | null> = st.board ?? [];
  return (
    <div className="board" style={{ gridTemplateColumns: `repeat(${c4 ? 7 : 3}, 1fr)`, maxWidth: c4 ? 448 : 320, width: "100%" }} dir="ltr">
      {board.map((x, i) => (
        <button key={i} className="cell" style={c4 ? { fontSize: 0 } : undefined} disabled={!can || (c4 ? board[i % 7] !== null : x !== null)}
          onClick={() => void m.move(c4 ? { column: i % 7 } : { cell: i })} aria-label={`${i}`}>
          {x === null ? "" : c4 ? <span className={`disc s${x}`} /> : x === 0 ? "X" : "O"}
        </button>
      ))}
    </div>
  );
}

/** فرق ساعة الخادم: كل نسخة من الاختبار وسباق ردّة الفعل تحمل now من الخادم */
function useServerClock(serverNow: number | undefined) {
  const off = useRef(0);
  const seen = useRef<number | undefined>(undefined);
  if (typeof serverNow === "number" && seen.current !== serverNow) { seen.current = serverNow; off.current = serverNow - Date.now(); }
  return useNow(200) + off.current;
}

function QuizBoard({ m }: { m: MatchHandle }) {
  const { t } = useI18n();
  const L = useLocalized();
  const v = m.view!;
  const st = v.state;
  const now = useServerClock(st.now);
  const seats = seatsOf(v);
  const nameAt = (seat: number) => seats[seat]?.player?.displayName ?? t("gr.aiPlayer", { level: t(`gr.levels.${seats[seat]?.ai?.level ?? "medium"}`) });
  const active = seats.filter((s) => !st.out?.includes(s.seat)).length;
  if (v.status === "waiting") return null;
  const ranking = [...seats].sort((a, b) => (st.scores?.[b.seat] ?? 0) - (st.scores?.[a.seat] ?? 0));
  if (st.phase === "done" || v.status === "finished") {
    return (
      <div className="card stack-1">
        <b>{t("gr.final")}</b>
        {ranking.map((s, i) => <div key={s.seat} className="row between"><span>#{i + 1} {nameAt(s.seat)}</span><b>{t("gr.pts", { n: st.scores?.[s.seat] ?? 0 })}</b></div>)}
      </div>
    );
  }
  const q = st.question as { id?: string | null; type?: "mcq" | "tf" | "riddle"; difficulty?: string | null; q: Loc; a: Loc[]; c: number | null } | null;
  const open = st.phase === "question";
  // قبل بداية السؤال مهلة قراءة قصيرة: الإجابة تُفتح عند qStart بتوقيت الخادم
  const ready = open && now >= (st.qStart ?? 0);
  const left = ready ? Math.max(0, st.deadline - now) : 0;
  const mine = st.mine as { c: number; pts: number | null } | null;
  const player = v.mySeat !== null && !st.out?.includes(v.mySeat);
  return (
    <div className="stack">
      <div className="row between small"><b>{t("gr.question", { n: st.idx + 1, total: st.total })}</b>{open && (ready
        ? <span className="badge badge-purple">{t("gr.secs", { s: Math.ceil(left / 1000) })}</span>
        : <span className="badge">{t("gr.getReady")} {Math.max(1, Math.ceil((st.qStart - now) / 1000))}</span>)}</div>
      {ready && <div className="progress"><i style={{ width: `${Math.min(100, (left / st.timeMs) * 100)}%`, transition: "width .2s linear" }} /></div>}
      {q && (
        <div className="card stack-1">
          {(q.type || q.difficulty) && <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            {q.type && q.type !== "mcq" && <span className="badge badge-gold">{t(`quiz.types.${q.type}`)}</span>}
            {q.difficulty && <span className="badge">{t(`quiz.d.${q.difficulty}`)}</span>}
          </div>}
          <p className="h3" style={{ margin: 0 }}>{L(q.q)}</p>
        </div>
      )}
      {q && (
        <div className={`quiz-answers ${q.a.length === 2 ? "quiz-tf" : ""}`}>
          {q.a.map((a, i) => {
            const cls = ["quiz-a", mine?.c === i && "picked", !open && q.c === i && "correct", !open && mine?.c === i && q.c !== i && "wrong"].filter(Boolean).join(" ");
            return <button key={i} className={cls} disabled={!ready || !player || !!mine || m.busy} onClick={() => void m.move({ action: "answer", choice: i })}>{L(a)}</button>;
          })}
        </div>
      )}
      {open ? <p className="small muted" style={{ textAlign: "center" }}>{mine ? t("gr.waitAnswers") : ""} {t("gr.answered", { n: st.answered?.length ?? 0, total: active })}</p>
        : player && <div className={`alert ${mine?.pts ? "alert-success" : "alert-error"}`}>{mine ? (mine.pts ? t("gr.correct", { n: mine.pts }) : t("gr.wrong")) : t("gr.noAnswer")}</div>}
      {!open && player && q?.id && <div className="row" style={{ justifyContent: "flex-end" }}><ReportQuestion key={q.id} id={q.id} /></div>}
      <div className="card stack-1">
        {ranking.map((s) => <div key={s.seat} className="row between small"><span>{nameAt(s.seat)}{st.answered?.includes(s.seat) && open ? " ✓" : ""}</span><b>{st.scores?.[s.seat] ?? 0}</b></div>)}
      </div>
    </div>
  );
}

/** سباق ردّة الفعل: كل لاعب يلعب جولاته الخمس على جهازه ثم يرسل الأزمنة، والخادم يتحقق ويحسب النقاط */
function ReflexRace({ m }: { m: MatchHandle }) {
  const { t } = useI18n();
  const v = m.view!;
  const st = v.state;
  const now = useServerClock(st.now);
  const [phase, setPhase] = useState<"idle" | "wait" | "go" | "sending">("idle");
  const [times, setTimes] = useState<number[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const goAt = useRef(0);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const seats = seatsOf(v);
  const nameAt = (seat: number) => seats[seat]?.player?.displayName ?? t("gr.aiPlayer", { level: t(`gr.levels.${seats[seat]?.ai?.level ?? "medium"}`) });
  const player = v.mySeat !== null && !st.out?.includes(v.mySeat);
  const sent = !!st.mine || (v.mySeat !== null && st.submitted?.includes(v.mySeat));
  const done = st.phase === "done" || v.status === "finished";
  const arm = () => { setPhase("wait"); timer.current = window.setTimeout(() => { goAt.current = performance.now(); setPhase("go"); }, 1500 + Math.random() * 2500); };
  const submit = async (all: number[]) => {
    setPhase("sending");
    const ok = await m.move({ action: "submit", rounds: all });
    if (!ok) { setTimes([]); setPhase("idle"); }
  };
  const tap = () => {
    if (phase === "wait") {
      window.clearTimeout(timer.current);
      const n = [...times, 0];
      setTimes(n); setMsg(t("games.tooSoon"));
      if (n.length >= 5) void submit(n); else arm();
      return;
    }
    if (phase !== "go") return;
    // أسرع من 100 مللي ثانية مستحيل بشرياً ويرفضه الخادم: نعدّه ضغطاً مبكراً
    const ms = Math.round(performance.now() - goAt.current);
    const val = ms < 100 ? 0 : Math.min(5000, ms);
    const n = [...times, val];
    setTimes(n); setMsg(val ? `${val} ms` : t("games.tooSoon"));
    if (n.length >= 5) void submit(n); else arm();
  };
  if (done) {
    const res = (st.results ?? {}) as Record<string, { score: number; rounds: number[] }>;
    const ranking = [...seats].sort((a, b) => (res[b.seat]?.score ?? -1) - (res[a.seat]?.score ?? -1));
    return (
      <div className="card stack-1">
        <b>{t("gr.final")}</b>
        {ranking.map((s, i) => <div key={s.seat} className="row between small"><span>#{i + 1} {nameAt(s.seat)}</span><span className="xs faint" dir="ltr">{res[s.seat]?.rounds?.map((x) => (x ? `${x}ms` : "×")).join(" · ")}</span><b>{t("gr.pts", { n: res[s.seat]?.score ?? 0 })}</b></div>)}
      </div>
    );
  }
  if (v.status !== "playing") return null;
  const wait = st.startAt - now;
  if (!player || sent) {
    return (
      <div className="stack-1">
        <p className="small muted" style={{ textAlign: "center" }}>{t("gr.reflexRace")}</p>
        {sent && <div className="alert alert-success">{t("gr.submitted")}{st.mine ? ` · ${t("gr.pts", { n: st.mine.score })}` : ""}</div>}
        <div className="card stack-1">{seats.map((s) => <div key={s.seat} className="row between small"><span>{nameAt(s.seat)}</span><span>{st.submitted?.includes(s.seat) ? "✓" : "…"}</span></div>)}</div>
      </div>
    );
  }
  if (phase === "idle") {
    return (
      <div className="state card">
        <p className="small muted">{t("gr.reflexRace")} · {t("games.reflexHint")}</p>
        {wait > 0 ? <div className="state-title">{t("gr.getReady")} {Math.ceil(wait / 1000)}</div>
          : <button className="btn btn-primary" onClick={() => { setTimes([]); setMsg(null); arm(); }}>{t("gr.reflexStart")}</button>}
      </div>
    );
  }
  return (
    <button className={`reflex-pad ${phase === "go" ? "go" : ""}`} onPointerDown={tap} disabled={phase === "sending"}>
      <span className="h2">{phase === "go" ? "!" : phase === "sending" ? "…" : "•••"}</span>
      <span className="small">{t("gr.roundN", { n: Math.min(5, times.length + 1) })} {msg && `· ${msg}`}</span>
    </button>
  );
}
