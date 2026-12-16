/**
 * إدارة الألعاب: نظرة عامة حية، إعدادات كل لعبة، الغرف (تفاصيل وتحكم وإغلاق)، المباريات، سجل الأحداث، والمحظورون من الألعاب.
 * كل إجراء يمر عبر /v1/admin/games/* حيث تُفرض الصلاحيات (games.monitor للعرض، games.manage للتعديل) ويُسجَّل في التدقيق.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n, useLocalized } from "../../lib/i18n";
import { fmtDate, fmtNum } from "../../lib/format";
import { Async, Empty, Field, Modal, Tabs, UserLine, useAsync, useToast } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { Head, useReason, type Loc, type Perm, type UC } from "./shared";

const AI_LEVELS = ["easy", "medium", "hard", "expert"] as const;
const KPIS = ["liveMatches", "playersInMatches", "searching", "roomsOpen", "roomsPublic", "presentInRooms", "matches24h", "aiMatches24h", "disconnects24h", "returns24h", "openReports", "bans"] as const;
const KINDS = ["friend", "voice", "room", "match", "ai", "solo"] as const;
const SESSION_STATUSES = ["waiting", "playing", "finished", "abandoned"] as const;
const MATCH_EVENTS = [
  "match_created", "match_started", "match_finished", "match_cancelled", "match_paused", "match_resumed", "player_disconnected", "player_returned", "ai_takeover",
  "seat_forfeit", "substitute", "substitute_disconnected", "seat_reclaimed", "queue_join", "queue_leave", "queue_reorder", "rotation", "admin_ended",
] as const;
const ROOM_EVENTS = [
  "room_created", "member_joined", "member_left", "join_requested", "request_rejected", "invited", "invite_declined", "banned", "unbanned", "chat_muted",
  "mic_requested", "mic_changed", "moderator", "ownership_transferred", "code_rotated", "room_locked", "settings_changed", "room_closed", "admin_locked", "admin_unlocked",
] as const;
/** الإعدادات التي تستطيع الإدارة قفلها على الغرفة، وعنوان كل منها */
const LOCK_LABELS = { chat: "gr.chatSetting", voice: "gr.voiceSetting", spectators: "gr.spectatorsSetting", gifts: "gr.giftsSetting" } as const;
const HOURS = [[1, "h1"], [24, "h24"], [168, "h168"], [720, "h720"]] as const;

type Tab = "overview" | "settings" | "rooms" | "sessions" | "events" | "bans";
type GameSettings = { aiEnabled?: boolean; aiLevels?: string[]; matchmaking?: boolean; rooms?: boolean; chat?: boolean; voice?: boolean; gifts?: boolean; reconnectSec?: number };
type OverviewGame = { slug: string; name: Loc; active: boolean; settings: GameSettings | null; playing: number; finished24h: number; rooms: number };
type Overview = Record<(typeof KPIS)[number], number> & { games: OverviewGame[] };
type GStat = { slug: string; matches: number; aiMatches: number; players: number; playSeconds: string | number; topRating: number };
type ARoom = { id: string; title: string; status: "open" | "locked" | "closed"; isPublic: boolean; game: string; owner: UC; members: number; reports: number; playing: boolean; present: number; matchesPlayed: number; createdAt: string; lastActivityAt: string; closedReason?: string | null };
type MatchPlayer = UC & { seat: number; score: number | null; result: string | null; online: boolean };
type RoomDetail = {
  room: {
    id: string; title: string; game: string; gameName: Loc; isPublic: boolean; status: string; matchesPlayed: number; spectatorCount: number;
    settings: { chat: string; voice: string; spectators: string; gifts: boolean; adminLocks?: Record<string, unknown> };
    owner: UC; members: Array<UC & { role: string; present: boolean; online: boolean }>;
    match: { id: string; status: string; players: MatchPlayer[]; ai: Array<{ seat: number; level: string }> } | null;
  };
  code: string | null;
  events: Array<{ id: string; type: string; createdAt: string }>;
  messages: Array<{ id: string; kind: string; body: string | null; data: Record<string, unknown>; deletedAt: string | null; createdAt: string; user: UC | null }>;
};
type ASession = {
  id: string; status: string; kind: string; rated: boolean; roomId: string | null; aiSeats: Record<string, string> | null; createdAt: string; finishedAt: string | null; winnerId: string | null;
  game: { slug: string; name: Loc }; host: UC; players: Array<{ id: string; displayName: string }>;
};
type AEvent = { id: string; type: string; roomId: string | null; sessionId: string | null; data: Record<string, unknown>; createdAt: string; actor: UC | null };
type ABan = { userId: string; until: string | null; reason: string; createdAt: string; user: UC };

export default function GamesAdmin({ can }: { can: (p: Perm) => boolean }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("overview");
  const manage = can("games.manage");
  return (
    <>
      <Head title={t("admin.games")} />
      <Tabs value={tab} onChange={setTab} items={[
        ["overview", t("admin.gm.overview")], ["settings", t("admin.gm.settings")], ["rooms", t("admin.gm.rooms")],
        ["sessions", t("admin.gm.sessions")], ["events", t("admin.gm.events")], ["bans", t("admin.gm.bans")],
      ]} />
      <div style={{ marginTop: 16 }}>
        {tab === "overview" && <OverviewTab />}
        {tab === "settings" && <SettingsTab manage={manage} />}
        {tab === "rooms" && <RoomsTab manage={manage} />}
        {tab === "sessions" && <SessionsTab manage={manage} />}
        {tab === "events" && <EventsTab />}
        {tab === "bans" && <BansTab manage={manage} />}
      </div>
    </>
  );
}

function Refresh({ onClick, children }: { onClick: () => void; children?: ReactNode }) {
  const { t } = useI18n();
  return <div className="row between wrap" style={{ marginBottom: 12, gap: 8 }}>{children ?? <span />}<button className="btn btn-ghost btn-sm" onClick={onClick}><Icon name="refresh" size={16} /> {t("admin.gm.refresh")}</button></div>;
}

// ───────────────────────── نظرة عامة ─────────────────────────
function OverviewTab() {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const s = useAsync(() => Promise.all([api<Overview>("/admin/games/overview"), api<{ items: GStat[] }>("/admin/games/stats")])
    .then(([o, st]) => ({ o, stats: new Map(st.items.map((x) => [x.slug, x])) })), []);
  return (
    <>
      <Refresh onClick={s.reload} />
      <Async s={s}>{({ o, stats }) => (
        <div className="stack">
          <div className="grid-3">{KPIS.map((k) => <div key={k} className="stat"><div className="l">{t(`admin.gm.k.${k}`)}</div><div className="v">{fmtNum(Number(o[k] ?? 0), locale)}</div></div>)}</div>
          <div className="table-wrap"><table className="table">
            <thead><tr>
              <th>{t("gr.game")}</th><th>{t("common.status")}</th><th>{t("admin.gm.playingNow")}</th><th>{t("admin.gm.finished24h")}</th><th>{t("admin.gm.openRooms")}</th>
              <th>{t("admin.gm.totalMatches")}</th><th>{t("admin.gm.vsAi")}</th><th>{t("admin.players")}</th><th>{t("admin.gm.playTime")}</th><th>{t("admin.gm.topRating")}</th>
            </tr></thead>
            <tbody>{o.games.map((g) => {
              const st = stats.get(g.slug);
              const hours = st ? Math.round(Number(st.playSeconds) / 360) / 10 : 0;
              return (
                <tr key={g.slug}>
                  <td><b>{L(g.name) || g.slug}</b></td>
                  <td><span className={`badge ${g.active ? "badge-success" : "badge-danger"}`}>{t(g.active ? "admin.gm.on" : "admin.gm.off")}</span></td>
                  <td>{fmtNum(g.playing, locale)}</td>
                  <td>{fmtNum(g.finished24h, locale)}</td>
                  <td>{fmtNum(g.rooms, locale)}</td>
                  <td>{fmtNum(st?.matches ?? 0, locale)}</td>
                  <td>{fmtNum(st?.aiMatches ?? 0, locale)}</td>
                  <td>{fmtNum(st?.players ?? 0, locale)}</td>
                  <td>{t("admin.gm.hoursN", { n: fmtNum(hours, locale) })}</td>
                  <td>{st?.topRating ? fmtNum(st.topRating, locale) : "—"}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
          <p className="xs faint">{t("admin.gm.statsNote")}</p>
        </div>
      )}</Async>
    </>
  );
}

// ───────────────────────── إعدادات الألعاب ─────────────────────────
function SettingsTab({ manage }: { manage: boolean }) {
  const { t } = useI18n();
  const s = useAsync(() => api<Overview>("/admin/games/overview"), []);
  return (
    <>
      <Refresh onClick={s.reload}><p className="small muted" style={{ margin: 0 }}>{t("admin.gm.settingsNote")}</p></Refresh>
      <Async s={s}>{(o) => <div className="grid-2">{o.games.map((g) => <GameSettingsCard key={g.slug} g={g} manage={manage} onSaved={s.reload} />)}</div>}</Async>
    </>
  );
}

type SettingsForm = { active: boolean; aiEnabled: boolean; aiLevels: string[]; matchmaking: boolean; rooms: boolean; chat: boolean; voice: boolean; gifts: boolean; reconnectSec: string };
const formOf = (g: OverviewGame): SettingsForm => {
  const s = g.settings ?? {};
  return {
    active: g.active, aiEnabled: s.aiEnabled !== false, aiLevels: s.aiLevels?.length ? [...s.aiLevels] : [...AI_LEVELS], matchmaking: s.matchmaking !== false,
    rooms: s.rooms !== false, chat: s.chat !== false, voice: s.voice !== false, gifts: s.gifts !== false, reconnectSec: String(s.reconnectSec ?? 90),
  };
};

function GameSettingsCard({ g, manage, onSaved }: { g: OverviewGame; manage: boolean; onSaved: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const [f, setF] = useState<SettingsForm>(() => formOf(g));
  const [busy, setBusy] = useState(false);
  useEffect(() => { setF(formOf(g)); }, [g]);
  const sec = Number(f.reconnectSec);
  const secBad = f.reconnectSec.trim() === "" || !Number.isInteger(sec) || sec < 15 || sec > 600;
  const lvlBad = f.aiLevels.length === 0;
  const dirty = JSON.stringify(f) !== JSON.stringify(formOf(g));
  const save = async () => {
    if (secBad || lvlBad) return;
    setBusy(true);
    try {
      await api(`/admin/games/${g.slug}`, {
        method: "PATCH",
        body: { active: f.active, settings: { aiEnabled: f.aiEnabled, aiLevels: AI_LEVELS.filter((l) => f.aiLevels.includes(l)), matchmaking: f.matchmaking, rooms: f.rooms, chat: f.chat, voice: f.voice, gifts: f.gifts, reconnectSec: sec } },
      });
      toast(t("common.saved"));
      onSaved();
    } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const sw = (k: "active" | "aiEnabled" | "matchmaking" | "rooms" | "chat" | "voice" | "gifts", label: string, hint?: string) => (
    <label className="row between" style={{ gap: 12, alignItems: "center" }}>
      <span className="small">{label}{hint && <span className="xs faint" style={{ display: "block" }}>{hint}</span>}</span>
      <input type="checkbox" className="switch" checked={f[k]} disabled={!manage} onChange={(e) => setF({ ...f, [k]: e.target.checked })} aria-label={label} />
    </label>
  );
  const toggleLevel = (l: string, on: boolean) => setF({ ...f, aiLevels: on ? [...f.aiLevels, l] : f.aiLevels.filter((x) => x !== l) });
  return (
    <div className="card stack-1" data-game={g.slug}>
      <div className="row between"><b>{L(g.name) || g.slug}</b><span className={`badge ${f.active ? "badge-success" : "badge-danger"}`}>{t(f.active ? "admin.gm.on" : "admin.gm.off")}</span></div>
      {sw("active", t("admin.gm.active"), t("admin.gm.activeHint"))}
      {sw("aiEnabled", t("admin.gm.aiEnabled"))}
      <div className="stack-1" style={{ opacity: f.aiEnabled ? 1 : 0.55 }}>
        <span className="xs muted">{t("admin.gm.aiLevels")}</span>
        <div className="row wrap" style={{ gap: 8 }}>
          {AI_LEVELS.map((l) => (
            <label key={l} className="chip" style={{ cursor: manage ? "pointer" : "default" }}>
              <input type="checkbox" checked={f.aiLevels.includes(l)} disabled={!manage} onChange={(e) => toggleLevel(l, e.target.checked)} /> {t(`gr.levels.${l}`)}
            </label>
          ))}
        </div>
        {lvlBad && <div className="field-error" role="alert">{t("admin.gm.aiLevelsMin")}</div>}
      </div>
      {sw("matchmaking", t("admin.gm.matchmaking"))}
      {sw("rooms", t("admin.gm.roomsOn"))}
      {sw("chat", t("admin.gm.chat"))}
      {sw("voice", t("admin.gm.voice"))}
      {sw("gifts", t("admin.gm.gifts"))}
      <Field label={t("admin.gm.reconnectSec")} hint={t("admin.gm.reconnectHint")} error={secBad ? t("admin.gm.reconnectRange") : null}>
        <input className="input" type="number" inputMode="numeric" min={15} max={600} value={f.reconnectSec} disabled={!manage} onChange={(e) => setF({ ...f, reconnectSec: e.target.value })} />
      </Field>
      {manage && <button className="btn btn-primary" disabled={busy || !dirty || secBad || lvlBad} onClick={save}>{t("common.save")}</button>}
    </div>
  );
}

// ───────────────────────── الغرف ─────────────────────────
function RoomsTab({ manage }: { manage: boolean }) {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState<"open" | "locked" | "closed">("open");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const s = useAsync(() => api<{ items: ARoom[] }>("/admin/games/rooms", { query: { status, q: query || undefined } }), [status, query]);
  return (
    <>
      <div className="row wrap" style={{ gap: 12, marginBottom: 12 }}>
        <Tabs value={status} onChange={setStatus} items={[["open", t("admin.gm.rs.open")], ["locked", t("admin.gm.rs.locked")], ["closed", t("admin.gm.rs.closed")]]} />
        <form className="row grow" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
          <input className="input grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("admin.gm.searchRooms")} aria-label={t("admin.gm.searchRooms")} maxLength={80} />
          <button className="btn btn-ghost">{t("common.search")}</button>
        </form>
        <button className="btn btn-ghost btn-sm" onClick={s.reload}><Icon name="refresh" size={16} /> {t("admin.gm.refresh")}</button>
      </div>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="game" title={t("admin.gm.noRooms")} /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>{t("gr.title")}</th><th>{t("gr.game")}</th><th>{t("gr.owner")}</th><th>{t("gr.members")}</th><th>{t("admin.present")}</th><th>{t("admin.gm.reports")}</th><th>{t("admin.gm.lastActivity")}</th><th /></tr></thead>
          <tbody>{d.items.map((r) => (
            <tr key={r.id}>
              <td>
                <b>{r.title}</b> {!r.isPublic && <Icon name="lock" size={14} />}
                {r.playing && <> <span className="badge badge-purple">{t("gr.liveMatch")}</span></>}
                {r.status === "closed" && r.closedReason && <div className="xs faint">{t(`admin.gm.closedBy.${r.closedReason}`)}</div>}
              </td>
              <td>{t(`games.names.${r.game}`)}</td>
              <td><UserLine u={r.owner} size={28} /></td>
              <td>{fmtNum(r.members, locale)}</td>
              <td>{fmtNum(r.present, locale)}</td>
              <td>{r.reports > 0 ? <span className="badge badge-danger">{fmtNum(r.reports, locale)}</span> : "—"}</td>
              <td className="xs muted">{fmtDate(r.lastActivityAt, locale)}</td>
              <td><button className="btn btn-ghost btn-sm" onClick={() => setOpen(r.id)}>{t("admin.gm.details")}</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}</Async>
      {open && <RoomDetailModal id={open} manage={manage} onClose={() => setOpen(null)} onChanged={s.reload} />}
    </>
  );
}

function RoomDetailModal({ id, manage, onClose, onChanged }: { id: string; manage: boolean; onClose: () => void; onChanged: () => void }) {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const { ask, el } = useReason();
  const [banFor, setBanFor] = useState<UC | null>(null);
  const s = useAsync(() => api<RoomDetail>(`/admin/games/rooms/${id}`), [id]);
  const closeRoom = async () => {
    const reason = await ask(t("admin.gm.closeRoom"));
    if (!reason) return;
    try { await api(`/admin/games/rooms/${id}/close`, { body: { reason } }); toast(t("admin.gm.roomClosedOk")); onChanged(); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const endMatch = async (sid: string) => {
    const reason = await ask(t("admin.gm.endMatch"));
    if (!reason) return;
    try { await api(`/admin/games/sessions/${sid}/end`, { body: { reason } }); toast(t("admin.gm.matchEnded")); s.reload(); onChanged(); } catch (x) { toast(errorText(x, t)); }
  };
  const control = async (patch: Record<string, string | boolean>) => {
    try { await api(`/admin/games/rooms/${id}/controls`, { body: patch }); toast(t(patch.unlock ? "admin.gm.unlocked" : "common.saved")); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const names = new Map((s.data?.room.members ?? []).map((m) => [m.id, m.displayName]));
  const msgBody = (m: RoomDetail["messages"][number]) => {
    if (m.deletedAt) return <i className="faint">{t("gr.msgDeleted")}</i>;
    if (m.kind === "system") return <i className="muted">{m.body === "joined" ? t("gr.sys.joined", { name: names.get(String(m.data?.userId)) ?? "…" }) : m.body}</i>;
    if (m.kind === "quick") return <span className="badge badge-purple">{t(`gr.quick.${m.body}`)}</span>;
    if (m.kind === "gift") return <span>🎁 {m.body} ×{Number(m.data?.quantity ?? 1)}</span>;
    return <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{m.body}</span>;
  };
  const roleLabel = (r: string) => t(r === "owner" ? "gr.owner" : r === "moderator" ? "gr.moderator" : "gr.member");
  return (
    <Modal title={s.data?.room.title ?? t("admin.gm.details")} onClose={onClose}>
      <Async s={s}>{(d) => {
        const r = d.room;
        const live = r.match && (r.match.status === "playing" || r.match.status === "waiting") ? r.match : null;
        const open = r.status !== "closed";
        const locked = Object.keys(r.settings.adminLocks ?? {}).filter((k): k is keyof typeof LOCK_LABELS => k in LOCK_LABELS);
        return (
          <div className="stack">
            <div className="row wrap small" style={{ gap: 8 }}>
              <span className="badge">{L(r.gameName) || t(`games.names.${r.game}`)}</span>
              <span className="badge">{t(r.isPublic ? "gr.public" : "gr.private")}</span>
              <span className={`badge ${open ? "badge-success" : "badge-danger"}`}>{t(`admin.gm.rs.${r.status}`)}</span>
              {d.code && <span className="badge">{t("gr.code")}: <b dir="ltr">{d.code}</b></span>}
              <span className="muted">{t("gr.membersN", { n: fmtNum(r.members.length, locale) })} · {t("gr.spectatorsN", { n: fmtNum(r.spectatorCount, locale) })} · {t("gr.matchesPlayed", { n: fmtNum(r.matchesPlayed, locale) })}</span>
              {open && <Link className="btn btn-ghost btn-sm" to={`/games/rooms/${r.id}`}>{t("gr.watch")}</Link>}
            </div>
            <div className="row between wrap" style={{ gap: 8 }}>
              <UserLine u={r.owner} sub={t("gr.owner")} />
              {manage && <button className="btn btn-danger btn-sm" onClick={() => setBanFor(r.owner)}>{t("admin.gm.banFromGames")}</button>}
            </div>

            <section className="card stack-1">
              <b className="small">{t("gr.liveMatch")}</b>
              {live ? <>
                <div className="stack-1">
                  {live.players.map((p) => <UserLine key={p.seat} u={p} size={28} sub={p.online ? undefined : t("gr.offline")} />)}
                  {live.ai.map((a) => <div key={a.seat} className="row small" style={{ gap: 8 }}><Icon name="spark" size={16} /> {t("admin.gm.aiPlayer", { level: t(`gr.levels.${a.level}`) })}</div>)}
                </div>
                {manage && <button className="btn btn-danger btn-sm" onClick={() => endMatch(live.id)}>{t("admin.gm.endMatch")}</button>}
              </> : <p className="small muted" style={{ margin: 0 }}>{t("gr.noMatch")}</p>}
            </section>

            {open && (
              <section className="card stack-1">
                <b className="small">{t("admin.gm.controls")}</b>
                <p className="xs faint" style={{ margin: 0 }}>{t("admin.gm.controlsHint")}</p>
                <div className="grid-2">
                  <Field label={t("gr.chatSetting")}>
                    <select className="input" value={r.settings.chat} disabled={!manage} onChange={(e) => control({ chat: e.target.value })}>
                      {["everyone", "players_during_match", "off"].map((v) => <option key={v} value={v}>{t(`gr.chatPolicies.${v}`)}</option>)}
                    </select>
                  </Field>
                  <Field label={t("gr.voiceSetting")}>
                    <select className="input" value={r.settings.voice} disabled={!manage} onChange={(e) => control({ voice: e.target.value })}>
                      {["off", "approval", "open", "friends"].map((v) => <option key={v} value={v}>{t(`gr.voicePolicies.${v}`)}</option>)}
                    </select>
                  </Field>
                  <Field label={t("gr.spectatorsSetting")}>
                    <select className="input" value={r.settings.spectators} disabled={!manage} onChange={(e) => control({ spectators: e.target.value })}>
                      {["everyone", "members", "off"].map((v) => <option key={v} value={v}>{t(`gr.spectatorPolicies.${v}`)}</option>)}
                    </select>
                  </Field>
                  <label className="row between" style={{ alignItems: "center", gap: 12 }}>
                    <span className="small">{t("gr.giftsSetting")}</span>
                    <input type="checkbox" className="switch" checked={!!r.settings.gifts} disabled={!manage} onChange={(e) => control({ gifts: e.target.checked })} aria-label={t("gr.giftsSetting")} />
                  </label>
                </div>
                <div className="row between wrap" style={{ gap: 8 }}>
                  {locked.length
                    ? <span className="row wrap small" style={{ gap: 6 }}><Icon name="lock" size={14} /> {t("admin.gm.lockedNow")} {locked.map((k) => <span key={k} className="badge badge-gold">{t(LOCK_LABELS[k])}</span>)}</span>
                    : <span className="xs muted">{t("admin.gm.noLocks")}</span>}
                  {manage && locked.length > 0 && <button className="btn btn-ghost btn-sm" onClick={() => control({ unlock: true })}>{t("admin.gm.unlock")}</button>}
                </div>
              </section>
            )}

            <section className="stack-1">
              <b className="small">{t("gr.members")}</b>
              <div className="stack-1" style={{ maxHeight: 220, overflow: "auto" }}>
                {r.members.map((m) => (
                  <div key={m.id} className="row between">
                    <UserLine u={m} size={28} sub={roleLabel(m.role)} />
                    {m.present && <span className="badge badge-success">{t("gr.here")}</span>}
                  </div>
                ))}
              </div>
            </section>

            <section className="stack-1">
              <b className="small">{t("admin.gm.recentEvents")}</b>
              {d.events.length === 0 ? <p className="small muted" style={{ margin: 0 }}>{t("common.empty")}</p> : (
                <ul className="stack-1" style={{ maxHeight: 220, overflow: "auto", listStyle: "none", padding: 0, margin: 0 }}>
                  {d.events.slice(0, 60).map((e) => <li key={e.id} className="row between small"><span>{t(`admin.gm.ev.${e.type}`)}</span><span className="xs faint">{fmtDate(e.createdAt, locale)}</span></li>)}
                </ul>
              )}
            </section>

            <section className="stack-1">
              <b className="small">{t("admin.gm.recentMessages")}</b>
              {d.messages.length === 0 ? <p className="small muted" style={{ margin: 0 }}>{t("common.empty")}</p> : (
                <ul className="stack-1" style={{ maxHeight: 260, overflow: "auto", listStyle: "none", padding: 0, margin: 0 }}>
                  {d.messages.map((m) => (
                    <li key={m.id} className="small">
                      <b className="xs">{m.user?.displayName ?? t("admin.gm.system")}</b> {msgBody(m)} <span className="xs faint">· {fmtDate(m.createdAt, locale)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {manage && open && <button className="btn btn-danger btn-block" onClick={closeRoom}>{t("admin.gm.closeRoom")}</button>}
          </div>
        );
      }}</Async>
      {el}
      {banFor && <BanModal preset={banFor} onClose={() => setBanFor(null)} onDone={() => setBanFor(null)} />}
    </Modal>
  );
}

// ───────────────────────── المباريات ─────────────────────────
function SessionsTab({ manage }: { manage: boolean }) {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const { ask, el } = useReason();
  const [status, setStatus] = useState<"" | (typeof SESSION_STATUSES)[number]>("playing");
  const [kind, setKind] = useState<"" | (typeof KINDS)[number]>("");
  const s = useAsync(() => api<{ items: ASession[] }>("/admin/games/sessions", { query: { status: status || undefined, kind: kind || undefined } }), [status, kind]);
  const end = async (id: string) => {
    const reason = await ask(t("admin.gm.endMatch"));
    if (!reason) return;
    try { await api(`/admin/games/sessions/${id}/end`, { body: { reason } }); toast(t("admin.gm.matchEnded")); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  return (
    <>
      <div className="row wrap" style={{ gap: 12, marginBottom: 12 }}>
        <select className="input" style={{ width: 190 }} value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label={t("common.status")}>
          <option value="">{t("admin.all")}</option>
          {SESSION_STATUSES.map((x) => <option key={x} value={x}>{t(`admin.gs.${x}`)}</option>)}
        </select>
        <select className="input" style={{ width: 210 }} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label={t("admin.gm.kind")}>
          <option value="">{t("admin.gm.allKinds")}</option>
          {KINDS.map((x) => <option key={x} value={x}>{t(`admin.gm.kinds.${x}`)}</option>)}
        </select>
        <span className="grow" />
        <button className="btn btn-ghost btn-sm" onClick={s.reload}><Icon name="refresh" size={16} /> {t("admin.gm.refresh")}</button>
      </div>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="game" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>{t("gr.game")}</th><th>{t("admin.gm.kind")}</th><th>{t("admin.players")}</th><th>{t("common.status")}</th><th>{t("admin.winner")}</th><th>{t("common.date")}</th><th /></tr></thead>
          <tbody>{d.items.map((x) => {
            const ai = Object.entries(x.aiSeats ?? {});
            const winner = x.winnerId ? x.players.find((p) => p.id === x.winnerId)?.displayName : null;
            const active = x.status === "waiting" || x.status === "playing";
            return (
              <tr key={x.id}>
                <td><b>{L(x.game.name) || x.game.slug}</b></td>
                <td>
                  <span className="badge">{t(`admin.gm.kinds.${x.kind}`)}</span>
                  {x.rated && <> <span className="badge badge-gold">{t("admin.gm.rated")}</span></>}
                </td>
                <td className="small">
                  {x.players.map((p) => p.displayName).join("، ") || "—"}
                  {ai.map(([seat, level]) => <div key={seat} className="xs faint">{t("admin.gm.aiPlayer", { level: t(`gr.levels.${level}`) })}</div>)}
                </td>
                <td><span className={`badge ${x.status === "playing" ? "badge-success" : x.status === "waiting" ? "badge-purple" : ""}`}>{t(`admin.gs.${x.status}`)}</span></td>
                <td className="small">{winner ?? "—"}</td>
                <td className="xs muted">{fmtDate(x.finishedAt ?? x.createdAt, locale)}</td>
                <td>
                  <div className="row" style={{ gap: 6 }}>
                    {x.roomId && <Link className="btn btn-ghost btn-sm" to={`/games/rooms/${x.roomId}`}>{t("admin.gm.room")}</Link>}
                    {manage && active && <button className="btn btn-danger btn-sm" onClick={() => end(x.id)}>{t("admin.gm.endMatch")}</button>}
                  </div>
                </td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}</Async>
      {el}
    </>
  );
}

// ───────────────────────── سجل الأحداث ─────────────────────────
function EventsTab() {
  const { t, locale } = useI18n();
  const [type, setType] = useState("");
  const [hours, setHours] = useState(24);
  const s = useAsync(() => api<{ items: AEvent[] }>("/admin/games/events", { query: { type: type || undefined, hours } }), [type, hours]);
  return (
    <>
      <div className="row wrap" style={{ gap: 12, marginBottom: 12 }}>
        <select className="input" style={{ width: 220 }} value={type} onChange={(e) => setType(e.target.value)} aria-label={t("admin.gm.type")}>
          <option value="">{t("admin.gm.allTypes")}</option>
          <optgroup label={t("admin.gm.matchEvents")}>{MATCH_EVENTS.map((x) => <option key={x} value={x}>{t(`admin.gm.ev.${x}`)}</option>)}</optgroup>
          <optgroup label={t("admin.gm.roomEvents")}>{ROOM_EVENTS.map((x) => <option key={x} value={x}>{t(`admin.gm.ev.${x}`)}</option>)}</optgroup>
        </select>
        <select className="input" style={{ width: 180 }} value={hours} onChange={(e) => setHours(Number(e.target.value))} aria-label={t("admin.gm.period")}>
          {HOURS.map(([h, k]) => <option key={h} value={h}>{t(`admin.gm.hours.${k}`)}</option>)}
        </select>
        <span className="grow" />
        <button className="btn btn-ghost btn-sm" onClick={s.reload}><Icon name="refresh" size={16} /> {t("admin.gm.refresh")}</button>
      </div>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="clock" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>{t("admin.gm.type")}</th><th>{t("admin.actor")}</th><th>{t("admin.gm.room")}</th><th>{t("common.date")}</th></tr></thead>
          <tbody>{d.items.map((e) => {
            const data = Object.keys(e.data ?? {}).length ? JSON.stringify(e.data, null, 1) : null;
            return (
              <tr key={e.id}>
                <td>
                  <b className="small">{t(`admin.gm.ev.${e.type}`)}</b>
                  {data && <details><summary className="xs muted" style={{ cursor: "pointer" }}>{t("admin.gm.details")}</summary><pre className="xs" dir="ltr" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{data}</pre></details>}
                </td>
                <td>{e.actor ? <UserLine u={e.actor} size={24} /> : <span className="small muted">{t("admin.gm.system")}</span>}</td>
                <td>{e.roomId ? <Link className="small" to={`/games/rooms/${e.roomId}`}>{t("admin.gm.room")}</Link> : "—"}</td>
                <td className="xs muted">{fmtDate(e.createdAt, locale)}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}</Async>
    </>
  );
}

// ───────────────────────── المحظورون من الألعاب ─────────────────────────
function BansTab({ manage }: { manage: boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const s = useAsync(() => api<{ items: ABan[] }>("/admin/games/bans"), []);
  const unban = async (b: ABan) => {
    if (!window.confirm(t("admin.gm.unbanConfirm", { name: b.user.displayName }))) return;
    try { await api(`/admin/games/bans/${b.userId}`, { method: "DELETE" }); toast(t("admin.gm.unbanned")); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const now = Date.now();
  return (
    <>
      <div className="row between wrap" style={{ gap: 12, marginBottom: 12 }}>
        {manage ? <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><Icon name="block" size={16} /> {t("admin.gm.addBan")}</button> : <span />}
        <button className="btn btn-ghost btn-sm" onClick={s.reload}><Icon name="refresh" size={16} /> {t("admin.gm.refresh")}</button>
      </div>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="shield" title={t("admin.gm.noBans")} /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>{t("admin.gm.user")}</th><th>{t("common.reason")}</th><th>{t("admin.gm.until")}</th><th>{t("common.date")}</th><th /></tr></thead>
          <tbody>{d.items.map((b) => {
            const expired = !!b.until && new Date(b.until).getTime() <= now;
            return (
              <tr key={b.userId}>
                <td><UserLine u={b.user} size={28} /></td>
                <td className="small" style={{ maxWidth: 320, overflowWrap: "anywhere" }}>{b.reason}</td>
                <td>{!b.until ? <span className="badge badge-danger">{t("admin.gm.permanent")}</span> : expired ? <span className="badge">{t("admin.gm.expired")}</span> : <span className="small">{fmtDate(b.until, locale)}</span>}</td>
                <td className="xs muted">{fmtDate(b.createdAt, locale)}</td>
                <td>{manage && <button className="btn btn-ghost btn-sm" onClick={() => unban(b)}>{t("admin.gm.unban")}</button>}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}</Async>
      {adding && <BanModal onClose={() => setAdding(false)} onDone={() => { setAdding(false); s.reload(); }} />}
    </>
  );
}

/** حظر مستخدم من الألعاب: بحث عن الحساب، مدة اختيارية (فارغة = دائم)، وسبب إلزامي يُسجَّل في التدقيق */
function BanModal({ preset, onClose, onDone }: { preset?: UC; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [user, setUser] = useState<UC | null>(preset ?? null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<UC[] | null>(null);
  const [days, setDays] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => {
    const term = q.trim();
    if (user || !term) { setResults(null); return; }
    const c = new AbortController();
    const h = setTimeout(() => api<{ items: UC[] }>("/search/users", { query: { q: term, limit: 8 }, signal: c.signal }).then((r) => setResults(r.items), () => {}), 250);
    return () => { clearTimeout(h); c.abort(); };
  }, [q, user]);
  const n = Number(days);
  const daysBad = days.trim() !== "" && (!/^\d+$/.test(days.trim()) || n < 1 || n > 3650);
  const reasonOk = reason.trim().length >= 3;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || daysBad || !reasonOk) return;
    setBusy(true); setErr(null);
    try {
      await api("/admin/games/bans", { body: { userId: user.id, reason: reason.trim(), ...(days.trim() ? { days: n } : {}) } });
      toast(t("admin.gm.banned"));
      onDone();
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  return (
    <Modal title={t("admin.gm.addBan")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {user ? (
          <div className="row between">
            <UserLine u={user} />
            {!preset && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setUser(null); setQ(""); }}>{t("admin.gm.change")}</button>}
          </div>
        ) : (
          <Field label={t("admin.gm.user")}>
            <input className="input" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("gr.searchUsers")} maxLength={64} />
          </Field>
        )}
        {!user && results && (results.length === 0 ? <p className="small muted" style={{ margin: 0 }}>{t("admin.gm.noResults")}</p> : (
          <div className="stack-1">{results.map((u) => <button key={u.id} type="button" className="chat-item" style={{ textAlign: "start" }} onClick={() => setUser(u)}><UserLine u={u} size={32} link={false} /></button>)}</div>
        ))}
        <Field label={t("admin.gm.days")} hint={t("admin.gm.daysHint")} error={daysBad ? t("admin.gm.daysRange") : null}>
          <input className="input" type="number" inputMode="numeric" min={1} max={3650} value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
        <Field label={t("common.reason")} hint={t("admin.reasonHint")}>
          <textarea className="textarea" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <p className="xs faint" style={{ margin: 0 }}>{t("admin.gm.banEffect")}</p>
        {!!err && <div className="field-error" role="alert">{errorText(err, t)}</div>}
        <button className="btn btn-danger btn-block" disabled={busy || !user || daysBad || !reasonOk}>{t("admin.gm.ban")}</button>
      </form>
    </Modal>
  );
}
