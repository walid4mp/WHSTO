import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n, useLocalized } from "../lib/i18n";
import { fmtDay, fmtNum } from "../lib/format";
import { getSocket } from "../lib/realtime";
import { Async, Avatar, Empty, ErrorState, Field, Loading, Modal, Tabs, UserLine, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import { ChessBoard, type ChessView } from "../components/games/ChessBoard";
import { DominoTable, type DominoView } from "../components/games/DominoTable";

type Loc = { ar: string; en: string; fr: string };
type Game = { id: string; slug: string; name: Loc; minPlayers: number; maxPlayers: number };
type Player = { id: string; username: string; displayName: string; avatarUrl: string | null; seat: number; state: string };
type GridView = { board: Array<number | null>; turn: number; winnerSeat: number | null; draw: boolean; reason?: string | null; check?: boolean };
type Session = { id: string; game: string; status: string; state: GridView; winnerId: string | null; players: Player[]; mySeat?: number | null; voiceRoomId?: string | null };
type UserCard = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null };

const CLIENTS = new Set(["tictactoe", "connect4", "chess", "domino", "reflex"]);

export default function Games() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"play" | "matches" | "board" | "achievements" | "competitions">("play");
  return (
    <main className="page page-wide">
      <div className="page-head"><h1 className="h2">{t("games.title")}</h1><XpBadge /></div>
      <Tabs value={tab} onChange={setTab} items={[["play", t("games.play")], ["matches", t("games.matches")], ["board", t("games.leaderboard")], ["achievements", t("games.achievements")], ["competitions", t("games.competitions")]]} />
      {tab === "play" && <GameList />}
      {tab === "matches" && <Matches />}
      {tab === "board" && <Leaderboard />}
      {tab === "achievements" && <Achievements />}
      {tab === "competitions" && <Competitions />}
    </main>
  );
}

function XpBadge() {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ xp: number; level: number; nextLevelXp: number }>("/me/xp"), []);
  if (!s.data) return null;
  const pct = Math.min(100, Math.round((s.data.xp / Math.max(1, s.data.nextLevelXp)) * 100));
  return <div className="stack-1" style={{ minWidth: 160 }}><div className="row between small"><b>{t("profile.level")} {s.data.level}</b><span className="muted">{fmtNum(s.data.xp, locale)} {t("games.xp")}</span></div><div className="progress"><i style={{ width: `${pct}%` }} /></div></div>;
}

function GameList() {
  const { t } = useI18n();
  const L = useLocalized();
  const nav = useNavigate();
  const s = useAsync(() => api<{ items: Game[] }>("/games"), []);
  const [challenge, setChallenge] = useState<Game | null>(null);
  return (
    <>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="game" title={t("common.empty")} /> : (
        <div className="grid-2">{d.items.map((g) => (
          <div key={g.id} className="card stack-1">
            <div className="row-2"><span className="state-icon" style={{ width: 48, height: 48 }}><Icon name="game" /></span><div><b>{L(g.name)}</b><div className="xs muted">{g.maxPlayers > 1 ? t("games.multi") : t("games.solo")}</div></div></div>
            {!CLIENTS.has(g.slug) ? <span className="badge">{t("common.soon")}</span> : g.maxPlayers > 1
              ? <button className="btn btn-primary btn-sm" onClick={() => setChallenge(g)}>{t("games.challenge")}</button>
              : <button className="btn btn-primary btn-sm" onClick={() => nav(`/games/play/${g.slug}`)}>{t("games.play")}</button>}
          </div>
        ))}</div>
      )}</Async>
      {challenge && <Challenge game={challenge} onClose={() => setChallenge(null)} onCreated={(id) => nav(`/games/session/${id}`)} />}
    </>
  );
}

function Challenge({ game, onClose, onCreated }: { game: Game; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<UserCard[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) { setItems([]); return; }
    const c = new AbortController();
    const h = setTimeout(() => api<{ items: UserCard[] }>("/search/users", { query: { q: q.trim(), limit: "8" }, signal: c.signal }).then((r) => setItems(r.items), () => {}), 250);
    return () => { clearTimeout(h); c.abort(); };
  }, [q]);
  const pick = async (u: UserCard) => {
    setErr(null);
    try { const r = await api<{ session: { id: string } }>(`/games/${game.slug}/sessions`, { body: { opponentId: u.id } }); onCreated(r.session.id); }
    catch (x) { setErr(errorText(x, t)); }
  };
  return (
    <Modal title={t("games.challenge")} onClose={onClose}>
      <div className="stack">
        <Field label={t("games.opponent")}><input className="input" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></Field>
        {err && <div className="alert alert-error">{err}</div>}
        {items.map((u) => <button key={u.id} className="card row between" style={{ textAlign: "start", cursor: "pointer", color: "inherit" }} onClick={() => pick(u)}><UserLine u={u} size={32} /><Icon name="arrow" size={18} /></button>)}
      </div>
    </Modal>
  );
}

function Matches() {
  const { t } = useI18n();
  const s = useAsync(() => api<{ items: Array<{ id: string; game: string; status: string; createdAt: string }> }>("/game-sessions"), []);
  return <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="game" title={t("games.noMatches")} /> : (
    <div className="stack-1">{d.items.map((m) => <Link key={m.id} to={`/games/session/${m.id}`} className="card row between" style={{ color: "inherit" }}><b>{t(`games.names.${m.game}`)}</b><span className="badge">{t(`games.status.${m.status}`)}</span></Link>)}</div>
  )}</Async>;
}

export function GameSession() {
  const { id = "" } = useParams();
  const { t } = useI18n();
  const s = useAsync(() => api<Session>(`/game-sessions/${id}`), [id]);
  return (
    <main className="page">
      <div className="page-head"><h1 className="h3">{s.data ? t(`games.names.${s.data.game}`) : t("games.title")}</h1><Link to="/games" className="btn btn-ghost btn-sm">{t("common.back")}</Link></div>
      <GamePanel id={id} />
    </main>
  );
}

/**
 * لوحة المباراة: للاعب (يلعب بدوره) أو للمشاهد داخل غرفة صوتية (للعرض فقط، بلا أيدٍ مخفية).
 * اللاعب يستلم game:update بنسخته الخاصة، والمشاهد يستلم voice:game بنسخة المشاهد.
 */
export function GamePanel({ id }: { id: string }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const s = useAsync(() => api<Session>(`/game-sessions/${id}`), [id]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const so = getSocket();
    const own = (v: Session) => { if (v.id === id) s.setData(v); };
    // نسخة المشاهد لا تحلّ أبداً محل نسخة اللاعب (التي تحمل قطعه الخاصة)
    const watch = (v: Session) => { if (v.id === id) s.setData((prev) => (prev && !prev.players.some((p) => p.id === user?.id) ? v : prev)); };
    so?.on("game:update", own);
    so?.on("voice:game", watch);
    return () => { so?.off("game:update", own); so?.off("voice:game", watch); };
  }, [id, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (path: string, body: object = {}) => {
    setBusy(true);
    try { const r = await api<{ session: Session }>(`/game-sessions/${id}/${path}`, { body }); s.setData(r.session); }
    catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  if (s.loading && !s.data) return <Loading />;
  if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />;
  const v = s.data!;
  const mine = v.players.find((p) => p.id === user?.id);
  const other = v.players.find((p) => p.id !== user?.id);
  const st = v.state;
  const over = v.status === "finished" || v.status === "abandoned";
  const myTurn = v.status === "playing" && mine && st.turn === mine.seat;
  const winner = v.players.find((p) => p.id === v.winnerId);
  const turnName = v.players.find((p) => p.seat === st.turn)?.displayName ?? "";
  const result = !over ? null : st.draw && !v.winnerId ? t("games.draw") : !mine ? (winner ? t("games.winnerIs", { name: winner.displayName }) : t("games.status.abandoned")) : v.winnerId === user?.id ? t("games.won") : t("games.lost");
  const c4 = v.game === "connect4";
  const isChess = v.game === "chess", isDomino = v.game === "domino";
  const reasonText = st.reason && st.reason !== "domino" ? (isChess ? t(`games.chess.${st.reason}`) : t(`games.domino.${st.reason}`)) : null;
  const seatMark = (seat: number) => isChess ? (seat === 0 ? t("games.chess.white") : t("games.chess.black")) : isDomino ? "" : c4 ? <span className={`disc s${seat}`} style={{ width: 12, height: 12, display: "inline-block" }} /> : seat === 0 ? "X" : "O";
  const mark = (x: number | null) => x === null ? "" : c4 ? <span className={`disc s${x}`} /> : x === 0 ? "X" : "O";
  return (
    <div className="stack">
      <div className="row between card">
        {v.players.map((p) => <div key={p.id} className={`row-2 ${v.status === "playing" && st.turn === p.seat ? "turn-on" : ""}`}><Avatar src={p.avatarUrl} name={p.displayName} size={36} /><div><b className="small">{p.displayName}</b><div className="xs muted">{isDomino && v.status !== "waiting" ? t("games.domino.tiles", { n: (st as unknown as DominoView).handCounts[p.seat] }) : seatMark(p.seat)}</div></div></div>)}
      </div>
      <div className="alert alert-info" role="status">{result ? <>{result}{reasonText && ` · ${reasonText}`}</> : v.status === "waiting" ? t("games.waiting") : <>{!mine ? t("games.turnOf", { name: turnName }) : myTurn ? t("games.yourTurn") : t("games.theirTurn")}{isChess && st.check && ` · ${t("games.chess.check")}`}</>}</div>
      {v.status === "waiting" && mine?.state === "invited" && <button className="btn btn-primary" disabled={busy} onClick={() => act("accept")}>{t("games.accept")}</button>}
      {isChess && v.status !== "waiting" ? <ChessBoard state={st as unknown as ChessView} seat={mine?.seat ?? 0} canMove={!!myTurn && !busy} onMove={(m) => act("move", m)} />
      : isDomino && v.status !== "waiting" ? <DominoTable state={st as unknown as DominoView} seat={mine?.seat ?? 0} spectator={!mine} canMove={!!myTurn && !busy} onMove={(m) => act("move", m)} />
      : !isChess && !isDomino && <div className="board" style={{ gridTemplateColumns: `repeat(${c4 ? 7 : 3}, 1fr)`, maxWidth: c4 ? 448 : 320 }}>
        {st.board.map((x, i) => (
          <button key={i} className="cell" style={c4 ? { fontSize: 0 } : undefined} disabled={!myTurn || busy || (c4 ? st.board[i % 7] !== null : x !== null)}
            onClick={() => act("move", c4 ? { column: i % 7 } : { cell: i })} aria-label={`${i}`}>{mark(x)}</button>
        ))}
      </div>}
      {v.status === "playing" && mine && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => confirm(t("games.resign") + "؟") && act("resign")}>{t("games.resign")}</button>}
      {over && mine && other && <p className="small muted" style={{ textAlign: "center" }}>{other.displayName}</p>}
    </div>
  );
}

/** لعبة ردّة الفعل: 5 جولات. الخادم يقيس المدة الكاملة ويرفض النتائج غير الممكنة */
export function ReflexGame() {
  const { t } = useI18n();
  const [phase, setPhase] = useState<"idle" | "wait" | "go" | "done">("idle");
  const [round, setRound] = useState(0);
  const [scores, setScores] = useState<number[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [result, setResult] = useState<{ score: number; accepted: boolean } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const session = useRef<string | null>(null);
  const goAt = useRef(0);
  const timer = useRef<number>(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const arm = () => { setPhase("wait"); setMsg(null); timer.current = window.setTimeout(() => { goAt.current = performance.now(); setPhase("go"); }, 1500 + Math.random() * 2500); };
  const start = async () => {
    setErr(null); setResult(null); setScores([]); setRound(0);
    try { const r = await api<{ sessionId: string }>("/games/reflex/play", { body: {} }); session.current = r.sessionId; arm(); }
    catch (x) { setErr(x); }
  };
  const finish = async (all: number[]) => {
    setPhase("done");
    try { const r = await api<{ score: number; accepted: boolean }>(`/game-sessions/${session.current}/finish`, { body: { score: all.reduce((a, b) => a + b, 0) } }); setResult(r); }
    catch (x) { setErr(x); }
  };
  const tap = () => {
    if (phase === "wait") {
      clearTimeout(timer.current);
      const n = [...scores, 0];
      setScores(n);
      if (n.length >= 5) finish(n); else { setRound(n.length); arm(); setMsg(t("games.tooSoon")); }
      return;
    }
    if (phase !== "go") return;
    const ms = Math.round(performance.now() - goAt.current);
    const pts = Math.max(0, 100 - Math.floor(ms / 5));
    setMsg(`${ms} ms`);
    const n = [...scores, pts];
    setScores(n);
    if (n.length >= 5) finish(n); else { setRound(n.length); arm(); }
  };
  return (
    <main className="page">
      <div className="page-head"><h1 className="h3">{t("games.names.reflex")}</h1><Link to="/games" className="btn btn-ghost btn-sm">{t("common.back")}</Link></div>
      {err ? <ErrorState error={err} /> : null}
      {phase === "idle" || phase === "done" ? (
        <div className="state card">
          {result && <><div className="state-title">{t("games.score")}: {result.score}</div>{!result.accepted && <div className="alert alert-error">{t("games.flagged")}</div>}</>}
          <p className="small muted">{t("games.reflexHint")}</p>
          <button className="btn btn-primary" onClick={start}>{t("games.play")}</button>
        </div>
      ) : (
        <button className={`reflex-pad ${phase === "go" ? "go" : ""}`} onPointerDown={tap}>
          <span className="h2">{phase === "go" ? "!" : "…"}</span>
          <span className="small">{round + 1} / 5 {msg && `· ${msg}`}</span>
        </button>
      )}
    </main>
  );
}

function Leaderboard() {
  const { t, locale } = useI18n();
  const [type, setType] = useState<"xp" | "gifts_received">("xp");
  const [period, setPeriod] = useState<"week" | "month" | "all">("week");
  const s = useAsync(() => api<{ items: Array<{ rank: number; user: UserCard; value: number }> }>("/leaderboards", { query: { type, period } }), [type, period]);
  return (
    <div className="stack">
      <div className="row" style={{ flexWrap: "wrap" }}>
        {(["xp", "gifts_received"] as const).map((k) => <button key={k} className={`chip ${type === k ? "active" : ""}`} onClick={() => setType(k)}>{t(`games.lb.${k}`)}</button>)}
        <span className="grow" />
        {(["week", "month", "all"] as const).map((k) => <button key={k} className={`chip ${period === k ? "active" : ""}`} onClick={() => setPeriod(k)}>{t(`games.period.${k}`)}</button>)}
      </div>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="trophy" title={t("common.empty")} /> : (
        <div className="stack-1">{d.items.map((r) => <div key={r.user.id} className="card row between"><div className="row-2"><b style={{ width: 28 }}>#{r.rank}</b><UserLine u={r.user} size={32} /></div><b>{fmtNum(r.value, locale)}</b></div>)}</div>
      )}</Async>
    </div>
  );
}

function Achievements() {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const s = useAsync(() => api<{ items: Array<{ id: string; slug: string; name: Loc; description: Loc; xp: number; earnedAt: string | null }> }>("/achievements"), []);
  return <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="trophy" title={t("common.empty")} /> : (
    <div className="grid-2">{d.items.map((a) => (
      <div key={a.id} className="card row-2" style={{ opacity: a.earnedAt ? 1 : 0.55 }}>
        <span className="state-icon" style={{ width: 44, height: 44 }}><Icon name="trophy" /></span>
        <div className="grow"><b className="small">{L(a.name)}</b><div className="xs muted">{L(a.description)}</div><div className="xs faint">+{a.xp} {t("games.xp")} {a.earnedAt && `· ${fmtDay(a.earnedAt, locale)}`}</div></div>
        {a.earnedAt && <Icon name="check" size={18} />}
      </div>
    ))}</div>
  )}</Async>;
}

type Metric = "post_likes" | "gifts_received" | "game_score" | "hashtag_posts";
type Phase = "upcoming" | "live" | "ending" | "ended";
type Competition = { id: string; title: Loc; description: Loc; rules: string; prize: string; metric: Metric; hashtag: string | null; gameSlug: string | null; rewardXp: number; rewardCoins: number; startsAt: string; endsAt: string; phase: Phase };
type CompetitionDetail = { competition: Omit<Competition, "phase">; leaderboard: Array<{ rank: number; score: number; user?: UserCard }>; myEntry: { postId: string | null } | null };
/** التسجيل مفتوح قبل البداية وأثناء المسابقة فقط (الخادم يرفض بعد endsAt) */
const canEnter = (p: Phase) => p === "upcoming" || p === "live";

function Competitions() {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const s = useAsync(() => api<{ items: Competition[] }>("/competitions"), []);
  const [open, setOpen] = useState<Competition | null>(null);
  return (
    <>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="trophy" title={t("games.noCompetitions")} /> : (
        <div className="stack">{d.items.map((c) => (
          <div key={c.id} className="card stack-1">
            <div className="row between"><b>{L(c.title)}</b><span className={`badge ${c.phase === "live" ? "badge-success" : ""}`}>{t(`games.phase.${c.phase}`)}</span></div>
            <p className="small muted">{L(c.description)}</p>
            <div className="xs faint">{t(`games.metric.${c.metric}`)} · {fmtDay(c.startsAt, locale)} – {fmtDay(c.endsAt, locale)} · {c.prize}</div>
            <button className={`btn btn-sm ${canEnter(c.phase) ? "btn-primary" : "btn-ghost"}`} style={{ justifySelf: "start" }} onClick={() => setOpen(c)}>{canEnter(c.phase) ? t("games.comp.enter") : t("games.comp.standings")}</button>
          </div>
        ))}</div>
      )}</Async>
      {open && <CompetitionModal c={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function CompetitionModal({ c, onClose }: { c: Competition; onClose: () => void }) {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const { user } = useAuth();
  const toast = useToast();
  const needsPost = c.metric === "post_likes";
  const d = useAsync(() => api<CompetitionDetail>(`/competitions/${c.id}`), [c.id]);
  const posts = useAsync(() => (needsPost && user ? api<{ items: Array<{ id: string; body: string | null; type: string; visibility: string }> }>(`/users/${user.id}/posts`) : Promise.resolve({ items: [] })), [needsPost, user?.id]);
  const [postId, setPostId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const enter = async () => {
    if (needsPost && !postId) { setErr(t("games.comp.choosePost")); return; }
    setBusy(true); setErr(null);
    try { await api(`/competitions/${c.id}/join`, { body: needsPost ? { postId } : {} }); toast(t("games.joined")); d.reload(); }
    catch (x) { setErr(errorText(x, t)); }
    finally { setBusy(false); }
  };
  const rewards = [c.rewardXp > 0 && t("games.comp.rewardXp", { n: fmtNum(c.rewardXp, locale) }), c.rewardCoins > 0 && t("games.comp.rewardCoins", { n: fmtNum(c.rewardCoins, locale) })].filter(Boolean).join(" · ");
  return (
    <Modal title={L(c.title)} onClose={onClose}>
      <div className="stack">
        <div className="row-2"><span className={`badge ${c.phase === "live" ? "badge-success" : ""}`}>{t(`games.phase.${c.phase}`)}</span><span className="xs faint">{fmtDay(c.startsAt, locale)} – {fmtDay(c.endsAt, locale)}</span></div>
        <p className="small">{L(c.description)}</p>
        <div className="card stack-1">
          <b className="small">{t(`games.metric.${c.metric}`)}</b>
          <span className="xs muted">{t(`games.comp.hint.${c.metric}`, { game: c.gameSlug ? t(`games.names.${c.gameSlug}`) : "", tag: c.hashtag ?? "" })}</span>
          <b className="small">{t("games.comp.prize")}</b>
          <span className="small">{c.prize}</span>
          {rewards && <span className="xs muted">{t("games.comp.reward")}: {rewards}</span>}
        </div>
        <Async s={d}>{(v) => (
          <div className="stack">
            <div className="stack-1"><b className="small">{t("games.comp.rules")}</b><p className="small muted" style={{ whiteSpace: "pre-wrap" }}>{v.competition.rules}</p></div>
            {v.myEntry ? <div className="alert alert-success">{t("games.comp.entered")}</div> : canEnter(c.phase) ? (
              <div className="stack-1">
                {needsPost && <Async s={posts}>{(p) => { const list = p.items.filter((x) => x.visibility === "public"); return list.length === 0 ? <p className="small muted">{t("games.comp.noPosts")}</p> : (
                  <Field label={t("games.comp.choosePost")}><select className="input" value={postId} onChange={(e) => setPostId(e.target.value)}><option value="">—</option>{list.map((x) => <option key={x.id} value={x.id}>{(x.body || x.type).slice(0, 60)}</option>)}</select></Field>
                ); }}</Async>}
                {err && <div className="alert alert-error">{err}</div>}
                <button className="btn btn-primary" style={{ justifySelf: "start" }} disabled={busy} onClick={enter}>{t("games.comp.enter")}</button>
              </div>
            ) : <div className="alert alert-info">{t("games.comp.closed")}</div>}
            {c.metric === "game_score" && c.gameSlug === "reflex" && canEnter(c.phase) && <Link className="btn btn-ghost btn-sm" style={{ justifySelf: "start" }} to="/games/play/reflex">{t("games.play")} · {t("games.names.reflex")}</Link>}
            <div className="stack-1">
              <b className="small">{t("games.comp.standings")}</b>
              {v.leaderboard.length === 0 ? <p className="small muted">{t("games.comp.noStandings")}</p> : v.leaderboard.slice(0, 20).map((r) => r.user && (
                <div key={r.user.id} className="row between"><div className="row-2"><b style={{ width: 28 }}>#{r.rank}</b><UserLine u={r.user} size={28} /></div><b>{fmtNum(r.score, locale)}</b></div>
              ))}
            </div>
          </div>
        )}</Async>
      </div>
    </Modal>
  );
}
