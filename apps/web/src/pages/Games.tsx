import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n, useLocalized } from "../lib/i18n";
import { fmtDay, fmtNum } from "../lib/format";
import { getSocket } from "../lib/realtime";
import { loadGames, maxSeats, useNow, type AiLevel, type GameInfo, type GameMode, type Loc, type MatchView, type TimeControl } from "../lib/games";
import { Async, Empty, ErrorState, Field, Modal, Tabs, UserLine, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import { MatchBoard, useMatch } from "../components/games/MatchBoard";
import { QuizPicker, QuizSoloModal, SuggestQuestionModal, quizBody, type QuizChoice } from "../components/games/Quiz";
import { CreateRoomModal, JoinByCode, RoomCard, TimeControlPicker, UserSearch, type RoomListItem } from "../components/games/RoomBits";

type UserCard = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType?: string | null };
type TabKey = "play" | "rooms" | "matches" | "stats" | "board" | "achievements" | "competitions";
const TABS: TabKey[] = ["play", "rooms", "matches", "stats", "board", "achievements", "competitions"];

export default function Games() {
  const { t } = useI18n();
  const [sp, setSp] = useSearchParams();
  const tab = TABS.includes(sp.get("tab") as TabKey) ? (sp.get("tab") as TabKey) : "play";
  const setTab = (k: TabKey) => setSp(k === "play" ? {} : { tab: k }, { replace: true });
  return (
    <main className="page page-wide">
      <div className="page-head"><h1 className="h2">{t("games.title")}</h1><XpBadge /></div>
      <Tabs value={tab} onChange={setTab} items={[["play", t("games.play")], ["rooms", t("gr.rooms")], ["matches", t("games.matches")], ["stats", t("gr.stats")], ["board", t("games.leaderboard")], ["achievements", t("games.achievements")], ["competitions", t("games.competitions")]]} />
      {tab === "play" && <GameList />}
      {tab === "rooms" && <RoomsTab />}
      {tab === "matches" && <Matches />}
      {tab === "stats" && <Stats />}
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

type ActiveGame = { id: string; game: string; status: string; kind: string; roomId: string | null; mode: GameMode; seat: number | null; myState: string | undefined; players: Array<UserCard & { seat: number }> };
/** المباريات الجارية: للعودة إليها بعد إغلاق الصفحة أو انقطاع الاتصال */
function ActiveGames() {
  const { t } = useI18n();
  const s = useAsync(() => api<{ items: ActiveGame[] }>("/me/active-games"), []);
  useEffect(() => {
    const so = getSocket();
    const h = () => s.reload();
    so?.on("mm:found", h);
    so?.on("game:invite", h);
    return () => { so?.off("mm:found", h); so?.off("game:invite", h); };
  }, [s.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s.data?.items.length) return null;
  return (
    <div className="card stack-1" style={{ marginBottom: "var(--s2)" }}>
      <b className="small">{t("gr.activeGames")}</b>
      {s.data.items.map((g) => (
        <Link key={g.id} to={g.roomId ? `/games/rooms/${g.roomId}` : `/games/session/${g.id}`} className="row between" style={{ color: "inherit" }}>
          <span className="small"><b>{t(`games.names.${g.game}`)}</b> · {g.players.map((p) => p.displayName).join("، ")}</span>
          <span className="btn btn-primary btn-sm">{g.myState === "invited" ? t("games.accept") : t("gr.resumeGame")}</span>
        </Link>
      ))}
    </div>
  );
}

function GameList() {
  const { t } = useI18n();
  const L = useLocalized();
  const nav = useNavigate();
  const toast = useToast();
  const s = useAsync(loadGames, []);
  const [modal, setModal] = useState<null | { kind: "ai" | "quick" | "challenge" | "room"; game: GameInfo }>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [quizSolo, setQuizSolo] = useState(false);
  const d0 = () => s.data?.items.find((g) => g.slug === "quiz") ?? null;
  const [suggest, setSuggest] = useState(false);
  const solo = async (g: GameInfo, quiz?: QuizChoice) => {
    setBusy(g.slug);
    try { const r = await api<{ session: MatchView }>(`/games/${g.slug}/solo`, { body: quiz ? { quiz: quizBody(quiz) } : {} }); nav(`/games/session/${r.session.id}`); }
    catch (e) { toast(errorText(e, t)); }
    finally { setBusy(null); }
  };
  return (
    <>
      <ActiveGames />
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="game" title={t("common.empty")} /> : (
        <div className="grid-2">{d.items.map((g) => {
          const f = g.features;
          return (
            <div key={g.id} className="card stack-1">
              <div className="row-2"><span className="state-icon" style={{ width: 48, height: 48 }}><Icon name="game" /></span><div className="grow"><b>{L(g.name)}</b><div className="xs muted">{g.meta ? g.meta.modes.map((x) => t(`gr.modes.${x}`)).join(" · ") : g.maxPlayers > 1 ? t("games.multi") : t("games.solo")}</div></div></div>
              {!g.meta ? (g.slug === "reflex" ? <Link className="btn btn-primary btn-sm" to="/games/play/reflex">{t("games.play")}</Link> : <span className="badge">{t("common.soon")}</span>) : (
                <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
                  {f?.ai && <button className="btn btn-primary btn-sm" onClick={() => setModal({ kind: "ai", game: g })}><Icon name="spark" size={16} /> {t("gr.vsAi")}</button>}
                  {f?.matchmaking && <button className="btn btn-sm" onClick={() => setModal({ kind: "quick", game: g })}><Icon name="search" size={16} /> {t("gr.quickMatch")}</button>}
                  {maxSeats(g) > 1 && <button className="btn btn-sm" onClick={() => setModal({ kind: "challenge", game: g })}><Icon name="users" size={16} /> {t("games.challenge")}</button>}
                  {f?.rooms && <button className="btn btn-sm" onClick={() => setModal({ kind: "room", game: g })}><Icon name="plus" size={16} /> {t("gr.createRoom")}</button>}
                  {f?.solo && g.slug !== "reflex" && <button className="btn btn-ghost btn-sm" disabled={busy === g.slug} onClick={() => (g.slug === "quiz" ? setQuizSolo(true) : solo(g))}>{t("gr.solo")}</button>}
                  {g.slug === "quiz" && <button className="btn btn-ghost btn-sm" onClick={() => setSuggest(true)}><Icon name="edit" size={16} /> {t("quiz.suggest")}</button>}
                  {g.slug === "reflex" && <Link className="btn btn-ghost btn-sm" to="/games/play/reflex">{t("gr.solo")}</Link>}
                </div>
              )}
            </div>
          );
        })}</div>
      )}</Async>
      {modal?.kind === "ai" && <AiModal game={modal.game} onClose={() => setModal(null)} />}
      {modal?.kind === "quick" && <QuickMatchModal game={modal.game} onClose={() => setModal(null)} />}
      {modal?.kind === "challenge" && <Challenge game={modal.game} onClose={() => setModal(null)} onCreated={(id) => nav(`/games/session/${id}`)} />}
      {modal?.kind === "room" && <CreateRoomModal game={modal.game.slug} onClose={() => setModal(null)} />}
      {quizSolo && <QuizSoloModal busy={busy === "quiz"} onClose={() => setQuizSolo(false)} onStart={(v) => { const g = d0(); if (g) void solo(g, v); }} />}
      {suggest && <SuggestQuestionModal onClose={() => setSuggest(false)} />}
    </>
  );
}

/** اللعب ضد الذكاء الاصطناعي: المستوى والنمط وعدد اللاعبين الآليين (في اللعب الجماعي) */
function AiModal({ game, onClose }: { game: GameInfo; onClose: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const nav = useNavigate();
  const levels = game.features?.aiLevels ?? ["easy", "medium", "hard", "expert"];
  const modes = game.meta?.modes ?? ["1v1"];
  const [level, setLevel] = useState<AiLevel>(levels.includes("medium") ? "medium" : levels[0]);
  const [mode, setMode] = useState<GameMode>(game.meta?.defaultMode ?? modes[0]);
  const max = (game.meta?.seats[mode]?.[1] ?? 2) - 1;
  const [count, setCount] = useState(1);
  const [tc, setTc] = useState<TimeControl>("none");
  const [quiz, setQuiz] = useState<QuizChoice>({ category: null, difficulty: null });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const start = async () => {
    setBusy(true); setErr(null);
    try { const r = await api<{ session: MatchView }>(`/games/${game.slug}/ai`, { body: { level, mode, aiCount: mode === "ffa" ? Math.min(count, max) : undefined, timeControl: game.slug === "chess" ? tc : undefined, quiz: game.slug === "quiz" ? quizBody(quiz) : undefined } }); nav(`/games/session/${r.session.id}`); }
    catch (e) { setErr(errorText(e, t)); setBusy(false); }
  };
  return (
    <Modal title={`${t("gr.vsAi")} · ${L(game.name)}`} onClose={onClose}>
      <div className="stack">
        <Field label={t("gr.aiLevel")}><div className="row" style={{ flexWrap: "wrap" }}>{levels.map((l) => <button key={l} className={`chip ${level === l ? "active" : ""}`} aria-pressed={level === l} onClick={() => setLevel(l)}>{t(`gr.levels.${l}`)}</button>)}</div></Field>
        {modes.length > 1 && <Field label={t("gr.mode")}><div className="row" style={{ flexWrap: "wrap" }}>{modes.map((x) => <button key={x} className={`chip ${mode === x ? "active" : ""}`} aria-pressed={mode === x} onClick={() => setMode(x)}>{t(`gr.modes.${x}`)}</button>)}</div></Field>}
        {mode === "ffa" && max > 1 && <Field label={t("gr.aiCount")}><input className="input" type="number" min={1} max={max} value={count} onChange={(e) => setCount(Math.max(1, Math.min(max, Number(e.target.value) || 1)))} /></Field>}
        {game.slug === "chess" && <TimeControlPicker value={tc} onChange={setTc} />}
        {game.slug === "quiz" && <QuizPicker value={quiz} onChange={setQuiz} />}
        {mode === "2v2" && <p className="small muted">{t("gr.modes.2v2")}: {t("gr.aiPlayer", { level: t(`gr.levels.${level}`) })} ×3</p>}
        <p className="xs muted">{t("gr.aiNote")}</p>
        {err && <div className="alert alert-error">{err}</div>}
        <button className="btn btn-primary btn-block" disabled={busy} onClick={start}>{busy ? t("common.loading") : t("games.play")}</button>
      </div>
    </Modal>
  );
}

type Ticket = { id: string; status: "searching" | "matched" | "cancelled" | "expired"; sessionId: string | null; createdAt: string; mode: GameMode };
/** المطابقة السريعة: خصم بمستوى قريب. الخادم يبلغ بالعثور عليه لحظياً، ونسأله دورياً احتياطاً */
function QuickMatchModal({ game, onClose }: { game: GameInfo; onClose: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const nav = useNavigate();
  const modes = (game.meta?.modes ?? ["1v1"]).filter((m) => m !== "ffa" || (game.meta?.seats.ffa?.[1] ?? 0) >= 2);
  const [mode, setMode] = useState<GameMode>(modes.includes(game.meta?.defaultMode ?? "1v1") ? game.meta!.defaultMode : modes[0]);
  const [partner, setPartner] = useState<UserCard | null>(null);
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const now = useNow(1000);
  const searching = ticket?.status === "searching";
  // الحدث اللحظي والسؤال الدوري قد يصلان معاً: تُفتح المباراة مرة واحدة فقط
  const went = useRef(false);
  const go = (sid: string) => { if (went.current) return; went.current = true; onClose(); nav(`/games/session/${sid}`); };
  useEffect(() => {
    if (!searching) return;
    const so = getSocket();
    const found = (p: { sessionId: string }) => go(p.sessionId);
    const expired = () => setTicket((x) => (x ? { ...x, status: "expired" } : x));
    so?.on("mm:found", found);
    so?.on("mm:expired", expired);
    const poll = window.setInterval(async () => {
      const r = await api<{ ticket: Ticket | null }>("/matchmaking").catch(() => null);
      if (r?.ticket?.sessionId) go(r.ticket.sessionId);
      else if (r?.ticket && r.ticket.status !== "searching") setTicket(r.ticket);
    }, 5000);
    return () => { so?.off("mm:found", found); so?.off("mm:expired", expired); window.clearInterval(poll); };
  }, [searching]); // eslint-disable-line react-hooks/exhaustive-deps
  const search = async () => {
    setErr(null);
    try {
      const r = await api<{ ticket: Ticket; sessionId: string | null }>("/matchmaking", { body: { game: game.slug, mode, partnerId: mode === "2v2" ? partner?.id : undefined } });
      if (r.sessionId) go(r.sessionId); else setTicket(r.ticket);
    } catch (e) { setErr(errorText(e, t)); }
  };
  const cancel = async () => { await api("/matchmaking", { method: "DELETE" }).catch(() => {}); setTicket(null); };
  const close = () => { if (searching) void cancel(); onClose(); };
  const waited = ticket ? Math.max(0, Math.floor((now - new Date(ticket.createdAt).getTime()) / 1000)) : 0;
  return (
    <Modal title={`${t("gr.quickMatch")} · ${L(game.name)}`} onClose={close}>
      <div className="stack">
        {searching ? (
          <div className="state">
            <span className="spinner" />
            <div className="state-title">{t("gr.searching")}</div>
            <div className="small muted">{t("gr.searchingFor", { s: waited })}</div>
            <button className="btn btn-ghost" onClick={cancel}>{t("gr.cancelSearch")}</button>
          </div>
        ) : (
          <>
            {ticket?.status === "expired" && <div className="alert alert-info">{t("gr.searchExpired")}</div>}
            {modes.length > 1 && <Field label={t("gr.mode")}><div className="row" style={{ flexWrap: "wrap" }}>{modes.map((x) => <button key={x} className={`chip ${mode === x ? "active" : ""}`} aria-pressed={mode === x} onClick={() => setMode(x)}>{t(`gr.modes.${x}`)}</button>)}</div></Field>}
            {mode === "2v2" && (partner
              ? <div className="row between card"><UserLine u={partner} size={32} /><button className="icon-btn" aria-label={t("common.cancel")} onClick={() => setPartner(null)}><Icon name="x" /></button></div>
              : <UserSearch label={t("gr.partnerOptional")} onPick={setPartner} />)}
            {err && <div className="alert alert-error">{err}</div>}
            <button className="btn btn-primary btn-block" onClick={search}>{t("gr.quickMatch")}</button>
          </>
        )}
      </div>
    </Modal>
  );
}

/** تحدي أصدقاء: خصم واحد، أو شريك وخصمان (2 ضد 2)، أو عدة لاعبين (للجميع) */
function Challenge({ game, onClose, onCreated }: { game: GameInfo; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const modes = game.meta?.modes ?? ["1v1"];
  const [mode, setMode] = useState<GameMode>(game.meta?.defaultMode ?? modes[0]);
  const [partner, setPartner] = useState<UserCard | null>(null);
  const [opps, setOpps] = useState<UserCard[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tc, setTc] = useState<TimeControl>("10+0");
  const [quiz, setQuiz] = useState<QuizChoice>({ category: null, difficulty: null });
  const need = mode === "1v1" ? 1 : mode === "2v2" ? 2 : Math.max(1, (game.meta?.seats.ffa?.[1] ?? 2) - 1);
  const send = async (list: UserCard[]) => {
    setErr(null); setBusy(true);
    try {
      const r = await api<{ session: { id: string } }>(`/games/${game.slug}/sessions`, { body: { opponentIds: list.map((u) => u.id), mode, partnerId: mode === "2v2" ? partner?.id : undefined, timeControl: game.slug === "chess" ? tc : undefined, quiz: game.slug === "quiz" ? quizBody(quiz) : undefined } });
      onCreated(r.session.id);
    } catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  const pick = (u: UserCard) => {
    if (mode === "1v1") { void send([u]); return; }
    if (mode === "2v2" && !partner) { setPartner(u); return; }
    setOpps((x) => (x.length < need ? [...x, u] : x));
  };
  const chosen = [...(partner ? [partner] : []), ...opps].map((u) => u.id);
  const ready = mode === "2v2" ? !!partner && opps.length === 2 : opps.length >= 1;
  return (
    <Modal title={t("games.challenge")} onClose={onClose}>
      <div className="stack">
        {modes.length > 1 && <div className="row" style={{ flexWrap: "wrap" }}>{modes.map((x) => <button key={x} className={`chip ${mode === x ? "active" : ""}`} aria-pressed={mode === x} onClick={() => { setMode(x); setOpps([]); setPartner(null); }}>{t(`gr.modes.${x}`)}</button>)}</div>}
        {mode === "2v2" && partner && <div className="row between card"><span className="small">{t("gr.partner")}</span><UserLine u={partner} size={28} /><button className="icon-btn" aria-label={t("common.cancel")} onClick={() => setPartner(null)}><Icon name="x" size={18} /></button></div>}
        {opps.map((u) => <div key={u.id} className="row between card"><span className="small">{t("games.opponent")}</span><UserLine u={u} size={28} /><button className="icon-btn" aria-label={t("common.cancel")} onClick={() => setOpps((x) => x.filter((y) => y.id !== u.id))}><Icon name="x" size={18} /></button></div>)}
        {game.slug === "chess" && <TimeControlPicker value={tc} onChange={setTc} />}
        {game.slug === "quiz" && <QuizPicker value={quiz} onChange={setQuiz} />}
        {(mode === "1v1" || (mode === "2v2" ? !partner || opps.length < 2 : opps.length < need)) && (
          <UserSearch label={mode === "2v2" && !partner ? t("gr.partner") : t("games.opponent")} onPick={pick} exclude={[...chosen, user?.id ?? ""]} />
        )}
        {err && <div className="alert alert-error">{err}</div>}
        {mode !== "1v1" && <button className="btn btn-primary btn-block" disabled={!ready || busy} onClick={() => send(opps)}>{t("games.challenge")}</button>}
      </div>
    </Modal>
  );
}

function RoomsTab() {
  const { t } = useI18n();
  const L = useLocalized();
  const games = useAsync(loadGames, []);
  const [game, setGame] = useState<string>("");
  const [create, setCreate] = useState(false);
  const mine = useAsync(() => api<{ items: RoomListItem[] }>("/game-rooms", { query: { scope: "mine" } }), []);
  const pub = useAsync(() => api<{ items: RoomListItem[] }>("/game-rooms", { query: { scope: "public", game: game || undefined } }), [game]);
  return (
    <div className="stack">
      <div className="row between" style={{ flexWrap: "wrap", gap: 8 }}>
        <JoinByCode />
        <button className="btn btn-primary" onClick={() => setCreate(true)}><Icon name="plus" size={18} /> {t("gr.createRoom")}</button>
      </div>
      <h2 className="h3">{t("gr.myRooms")}</h2>
      <Async s={mine}>{(d) => d.items.length === 0 ? <Empty icon="users" title={t("gr.noRooms")} /> : <div className="grid-2">{d.items.map((r) => <RoomCard key={r.id} r={r} />)}</div>}</Async>
      <div className="row between" style={{ flexWrap: "wrap", gap: 8 }}>
        <h2 className="h3">{t("gr.publicRooms")}</h2>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <button className={`chip ${game === "" ? "active" : ""}`} onClick={() => setGame("")}>{t("gr.allGames")}</button>
          {games.data?.items.filter((g) => g.features?.rooms).map((g) => <button key={g.slug} className={`chip ${game === g.slug ? "active" : ""}`} onClick={() => setGame(g.slug)}>{L(g.name)}</button>)}
        </div>
      </div>
      <Async s={pub}>{(d) => d.items.length === 0 ? <Empty icon="globe" title={t("gr.noPublicRooms")} /> : <div className="grid-2">{d.items.map((r) => <RoomCard key={r.id} r={r} />)}</div>}</Async>
      {create && <CreateRoomModal onClose={() => setCreate(false)} />}
    </div>
  );
}

type GameStat = { game: string; name: Loc; matches: number; wins: number; losses: number; draws: number; points: number; rating: number; streak: number; bestStreak: number; aiMatches: number; aiWins: number };
function Stats() {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const s = useAsync(() => api<{ total: { matches: number; wins: number; losses: number; draws: number; points: number }; games: GameStat[] }>("/me/game-stats"), []);
  return (
    <Async s={s}>{(d) => d.games.length === 0 ? <Empty icon="chart" title={t("gr.noStats")} /> : (
      <div className="stack">
        <div className="grid-3">
          {([["matches", d.total.matches], ["winsLbl", d.total.wins], ["lossesLbl", d.total.losses], ["drawsLbl", d.total.draws], ["points", d.total.points]] as const).map(([k, n]) => (
            <div key={k} className="card stack-1" style={{ textAlign: "center" }}><span className="xs muted">{t(`gr.${k}`)}</span><b className="h3">{fmtNum(n ?? 0, locale)}</b></div>
          ))}
        </div>
        <div className="grid-2">
          {d.games.map((g) => {
            const decided = g.matches - g.aiMatches;
            const rate = decided > 0 ? Math.round(((g.wins - g.aiWins) / decided) * 100) : null;
            return (
              <div key={g.game} className="card stack-1">
                <div className="row between"><b>{L(g.name)}</b><span className="badge badge-gold">{t("gr.rating")} {g.rating}</span></div>
                <div className="stat-grid small">
                  <span>{t("gr.matches")}</span><b>{g.matches}</b>
                  <span>{t("gr.winsLbl")}</span><b>{g.wins}</b>
                  <span>{t("gr.lossesLbl")}</span><b>{g.losses}</b>
                  <span>{t("gr.drawsLbl")}</span><b>{g.draws}</b>
                  <span>{t("gr.points")}</span><b>{fmtNum(g.points, locale)}</b>
                  <span>{t("gr.streak")}</span><b>{g.streak}</b>
                  <span>{t("gr.bestStreak")}</span><b>{g.bestStreak}</b>
                  <span>{t("gr.aiMatches")}</span><b>{g.aiMatches}</b>
                  {rate !== null && <><span>{t("gr.winRate")}</span><b>{rate}%</b></>}
                </div>
              </div>
            );
          })}
        </div>
        <p className="xs muted">{t("gr.rankedNote")}</p>
      </div>
    )}</Async>
  );
}

function Matches() {
  const { t } = useI18n();
  const s = useAsync(() => api<{ items: Array<{ id: string; game: string; status: string; mode: GameMode; kind: string; roomId: string | null; myResult: string | null; createdAt: string }> }>("/game-sessions"), []);
  return <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="game" title={t("games.noMatches")} /> : (
    <div className="stack-1">{d.items.map((m) => (
      <Link key={m.id} to={`/games/session/${m.id}`} className="card row between" style={{ color: "inherit" }}>
        <span><b>{t(`games.names.${m.game}`)}</b> <span className="xs muted">· {t(`gr.modes.${m.mode ?? "1v1"}`)}{m.kind === "ai" ? ` · ${t("gr.vsAi")}` : ""}</span></span>
        <span className="row" style={{ gap: 4 }}>
          {m.myResult && <span className={`badge ${m.myResult === "win" ? "badge-success" : m.myResult === "loss" ? "badge-danger" : ""}`}>{m.myResult === "win" ? t("games.won") : m.myResult === "loss" ? t("games.lost") : t("games.draw")}</span>}
          <span className="badge">{t(`games.status.${m.status}`)}</span>
        </span>
      </Link>
    ))}</div>
  )}</Async>;
}

export function GameSession() {
  const { id = "" } = useParams();
  const { t } = useI18n();
  const m = useMatch(id);
  const v = m.view;
  return (
    <main className="page">
      <div className="page-head">
        <h1 className="h3">{v ? t(`games.names.${v.game}`) : t("games.title")}{v && v.kind === "ai" && <span className="badge badge-purple" style={{ marginInlineStart: 8 }}>{t("gr.vsAi")}</span>}</h1>
        <div className="row">{v?.roomId && <Link to={`/games/rooms/${v.roomId}`} className="btn btn-sm">{t("gr.rooms")}</Link>}<Link to="/games" className="btn btn-ghost btn-sm">{t("common.back")}</Link></div>
      </div>
      <MatchBoard m={m} />
      {v && (v.status === "finished" || v.status === "abandoned") && v.kind === "ai" && <p className="xs muted" style={{ textAlign: "center" }}>{t("gr.aiNote")}</p>}
    </main>
  );
}

/**
 * لوحة مباراة مدمجة (داخل الغرفة الصوتية): للاعب بنسخته الخاصة، وللحاضرين في الغرفة بنسخة المشاهد.
 */
export function GamePanel({ id }: { id: string }) {
  const m = useMatch(id);
  return <MatchBoard m={m} />;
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

type LbType = "xp" | "rating" | "wins" | "points" | "gifts_received";
function Leaderboard() {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const games = useAsync(loadGames, []);
  const [type, setType] = useState<LbType>("xp");
  const [game, setGame] = useState("");
  const [period, setPeriod] = useState<"week" | "month" | "all">("week");
  // الترتيب حسب التصنيف والفوز والنقاط يحسب المباريات بين اللاعبين فقط
  const perGame = type === "rating" || type === "wins" || type === "points";
  const s = useAsync(() => api<{ items: Array<{ rank: number; user: UserCard; value: number }> }>("/leaderboards", { query: { type, period, game: perGame && game ? game : undefined } }), [type, period, game, perGame]);
  const label = (k: LbType) => (k === "xp" || k === "gifts_received" ? t(`games.lb.${k}`) : t(`gr.lb.${k}`));
  return (
    <div className="stack">
      <div className="row" style={{ flexWrap: "wrap" }}>
        {(["xp", "rating", "wins", "points", "gifts_received"] as const).map((k) => <button key={k} className={`chip ${type === k ? "active" : ""}`} aria-pressed={type === k} onClick={() => setType(k)}>{label(k)}</button>)}
        <span className="grow" />
        {(["week", "month", "all"] as const).map((k) => <button key={k} className={`chip ${period === k ? "active" : ""}`} aria-pressed={period === k} onClick={() => setPeriod(k)}>{t(`games.period.${k}`)}</button>)}
      </div>
      {perGame && (
        <div className="row" style={{ flexWrap: "wrap" }}>
          <button className={`chip ${game === "" ? "active" : ""}`} onClick={() => setGame("")}>{t("gr.allGames")}</button>
          {games.data?.items.filter((g) => g.meta).map((g) => <button key={g.slug} className={`chip ${game === g.slug ? "active" : ""}`} onClick={() => setGame(g.slug)}>{L(g.name)}</button>)}
        </div>
      )}
      {perGame && <p className="xs muted">{t("gr.rankedNote")}</p>}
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
