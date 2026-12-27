/**
 * أجزاء مشتركة لغرف اللعب: بطاقة الغرفة في القوائم، الدخول بالرمز، ونموذج إنشاء الغرفة وإعداداتها.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n, useLocalized } from "../../lib/i18n";
import { AI_LEVELS, ROTATIONS, TIME_CONTROLS, loadGames, secondsLeft, useNow, type Card, type GameInfo, type GameMode, type Loc, type RoomFor, type RoomSettings, type TimeControl } from "../../lib/games";
import { Async, Avatar, Field, Modal, UserLine, useAsync } from "../ui";
import { Icon } from "../Icon";
import { QuizPicker } from "./Quiz";

export type RoomListItem = {
  id: string; title: string; game: string; gameName: Loc; isPublic: boolean; status: string; mode: GameMode; seats: number; joinPolicy: string;
  owner: Card | undefined; myRole: string | null; myState: string | null; members: number; present: number; playing: boolean; lastActivityAt: string;
};

export function RoomCard({ r }: { r: RoomListItem }) {
  const { t } = useI18n();
  const L = useLocalized();
  return (
    <Link to={`/games/rooms/${r.id}`} className="card stack-1" style={{ color: "inherit" }}>
      <div className="row between"><b className="ellipsis">{r.title}</b>{r.playing ? <span className="badge badge-success">{t("gr.liveMatch")}</span> : <span className="badge">{t("gr.idle")}</span>}</div>
      <div className="xs muted">{r.gameName ? L(r.gameName) : t(`games.names.${r.game}`)} · {t(`gr.modes.${r.mode}`)}</div>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <span className={`badge ${r.isPublic ? "badge-blue" : ""}`}><Icon name={r.isPublic ? "globe" : "lock"} size={12} /> {r.isPublic ? t("gr.public") : t("gr.private")}</span>
        {r.status === "locked" && <span className="badge badge-warning">{t("gr.locked")}</span>}
        <span className="badge">{t("gr.membersN", { n: r.members })}</span>
        {r.present > 0 && <span className="badge badge-purple">{t("gr.here")}: {r.present}</span>}
        {r.myRole === "owner" && <span className="badge badge-gold">{t("gr.owner")}</span>}
        {r.myRole === "moderator" && <span className="badge badge-gold">{t("gr.moderator")}</span>}
        {r.myState === "invited" && <span className="badge badge-success">{t("gr.invitedYou")}</span>}
        {r.myState === "requested" && <span className="badge">{t("gr.requested")}</span>}
      </div>
      {r.owner && <div className="row-2 xs muted"><Avatar src={r.owner.avatarUrl} name={r.owner.displayName} size={20} />{r.owner.displayName}</div>}
    </Link>
  );
}

/** الدخول برمز الغرفة: يعرض الغرفة أولاً ثم ينضم (معرفة الرمز تعادل الدعوة ما لم تكن الغرفة بالطلب فقط) */
export function JoinByCode() {
  const { t } = useI18n();
  const L = useLocalized();
  const nav = useNavigate();
  const [code, setCode] = useState("");
  const [found, setFound] = useState<{ room: { id: string; title: string; game: string; gameName: Loc; owner: Card; isPublic: boolean; members: number; joinPolicy: string }; myState: string | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const find = async () => {
    setErr(null); setFound(null);
    const c = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(c)) { setErr(t("gr.enterCode")); return; }
    setBusy(true);
    try { setFound(await api(`/game-rooms/code/${c}`)); }
    catch (e) { setErr(errorText(e, t)); }
    finally { setBusy(false); }
  };
  const join = async () => {
    if (!found) return;
    setBusy(true); setErr(null);
    try {
      if (found.myState !== "member") await api<RoomFor>(`/game-rooms/${found.room.id}/join`, { body: { code: code.trim().toUpperCase() } });
      nav(`/games/rooms/${found.room.id}`);
    } catch (e) { setErr(errorText(e, t)); setBusy(false); }
  };
  return (
    <div className="stack-1" style={{ minWidth: 260, flex: "1 1 260px", maxWidth: 420 }}>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void find(); }}>
        <input className="input" value={code} maxLength={6} dir="ltr" style={{ letterSpacing: 3, textTransform: "uppercase" }} placeholder="ABC123" aria-label={t("gr.code")} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} />
        <button className="btn" disabled={busy}>{t("gr.find")}</button>
      </form>
      {err && <div className="alert alert-error">{err}</div>}
      {found && (
        <div className="card row between">
          <div><b>{found.room.title}</b><div className="xs muted">{L(found.room.gameName)} · {found.room.owner?.displayName} · {t("gr.membersN", { n: found.room.members })}</div></div>
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={join}>{found.myState === "member" ? t("gr.enter") : found.room.joinPolicy === "request" ? t("gr.requestJoin") : t("gr.join")}</button>
        </div>
      )}
    </div>
  );
}

const DEFAULTS: Omit<RoomSettings, "mode" | "seats"> = {
  rotation: "winner_stays", allowPartners: true, queueJoin: "both", autoStart: true, joinPolicy: "request", spectators: "everyone", maxSpectators: 100,
  chat: "everyone", voice: "approval", spectatorsCanSpeak: false, gifts: true, effects: true, aiFill: false, aiLevel: "medium", aiMax: 1,
  reconnectSec: 120, timeControl: "10+0", absence: "forfeit", successorId: null, successorPolicy: "moderator",
};

/** اختيار نظام وقت الشطرنج (الدقائق + الزيادة بعد كل نقلة) */
export function TimeControlPicker({ value, onChange }: { value: TimeControl; onChange: (v: TimeControl) => void }) {
  const { t } = useI18n();
  return (
    <Field label={t("games.chess.timeControl")} hint={t("games.chess.timeHint")}>
      <div className="row" style={{ flexWrap: "wrap" }} role="radiogroup" aria-label={t("games.chess.timeControl")} data-testid="time-control">
        {TIME_CONTROLS.map((k) => <button key={k} type="button" role="radio" className={`chip ${value === k ? "active" : ""}`} aria-checked={value === k} onClick={() => onChange(k)} dir="ltr">{k === "none" ? t("games.chess.noClock") : k}</button>)}
      </div>
    </Field>
  );
}

function Choice<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void; disabled?: boolean }) {
  return <Field label={label}><select className="input" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}>{options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>;
}
function Toggle({ label, value, onChange, disabled }: { label: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <label className="row between small" style={{ cursor: disabled ? "not-allowed" : "pointer" }}><span>{label}</span><input type="checkbox" checked={value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /></label>;
}
const LOCK_LABELS = { chat: "gr.chatSetting", voice: "gr.voiceSetting", spectators: "gr.spectatorsSetting", gifts: "gr.giftsSetting" } as const;

/** حقول إعدادات الغرفة (للإنشاء والتعديل). lockShape: لا يتغير النمط وعدد اللاعبين أثناء مباراة */
export function RoomSettingsFields({ game, value, onChange, lockShape, owner, members }: { game: GameInfo; value: RoomSettings; onChange: (v: RoomSettings) => void; lockShape?: boolean; owner?: boolean; members?: Card[] }) {
  const { t, locale } = useI18n();
  const [adv, setAdv] = useState(false);
  const set = <K extends keyof RoomSettings>(k: K, v: RoomSettings[K]) => onChange({ ...value, [k]: v });
  const modes = game.meta?.modes ?? ["1v1"];
  const range = game.meta?.seats[value.mode] ?? [2, 2];
  const levels = game.features?.aiLevels ?? AI_LEVELS;
  // ما قفلته إدارة المنصة يظهر معطّلاً مع ملاحظة (والخادم يرفض تغييره على أي حال)
  const locks = value.adminLocks ?? {};
  const locked = (Object.keys(LOCK_LABELS) as Array<keyof typeof LOCK_LABELS>).filter((k) => locks[k] !== undefined);
  const lk = (k: keyof typeof LOCK_LABELS, l: string) => (locks[k] !== undefined ? `${l} · ${t("gr.lockedByAdmin")}` : l);
  return (
    <div className="stack">
      {locked.length > 0 && <div className="alert alert-info small" role="note"><Icon name="lock" size={14} /> {t("gr.adminLockedNote", { list: locked.map((k) => t(LOCK_LABELS[k])).join(locale === "ar" ? "، " : ", ") })}</div>}
      {modes.length > 1 && <Choice label={t("gr.mode")} value={value.mode} disabled={lockShape} options={modes.map((m) => [m, t(`gr.modes.${m}`)])} onChange={(m) => { const r = game.meta?.seats[m] ?? [2, 2]; onChange({ ...value, mode: m, seats: Math.min(r[1], Math.max(r[0], value.seats)) }); }} />}
      {range[0] !== range[1] && <Field label={t("gr.seats")}><input className="input" type="number" min={range[0]} max={range[1]} value={value.seats} disabled={lockShape} onChange={(e) => set("seats", Math.min(range[1], Math.max(range[0], Number(e.target.value) || range[0])))} /></Field>}
      {lockShape && <p className="xs muted">{t("gr.lockedDuringMatch")}</p>}
      <Choice label={t("gr.joinPolicy")} value={value.joinPolicy} options={(["open", "request", "invite"] as const).map((k) => [k, t(`gr.joinPolicies.${k}`)])} onChange={(v) => set("joinPolicy", v)} />
      <Choice label={t("gr.rotation")} value={value.rotation} options={ROTATIONS.map((k) => [k, t(`gr.rotations.${k}`)])} onChange={(v) => set("rotation", v)} />
      <Toggle label={t("gr.autoStart")} value={value.autoStart} onChange={(v) => set("autoStart", v)} />
      {game.slug === "chess" && <TimeControlPicker value={value.timeControl ?? "10+0"} onChange={(v) => set("timeControl", v)} />}
      {game.slug === "quiz" && <QuizPicker value={{ category: value.quizCategory ?? null, difficulty: value.quizDifficulty ?? null }} onChange={(v) => onChange({ ...value, quizCategory: v.category, quizDifficulty: v.difficulty })} />}
      <button type="button" className="btn btn-ghost btn-sm" style={{ justifySelf: "start" }} aria-expanded={adv} onClick={() => setAdv(!adv)}><Icon name="sliders" size={16} /> {t("gr.advanced")}</button>
      {adv && (
        <div className="stack">
          <Choice label={t("gr.queueJoin")} value={value.queueJoin} options={(["both", "single", "pair"] as const).map((k) => [k, t(`gr.queueJoins.${k}`)])} onChange={(v) => onChange({ ...value, queueJoin: v, allowPartners: v !== "single" })} />
          <Choice label={lk("spectators", t("gr.spectatorsSetting"))} disabled={locks.spectators !== undefined} value={value.spectators} options={(["everyone", "members", "off"] as const).map((k) => [k, t(`gr.spectatorPolicies.${k}`)])} onChange={(v) => set("spectators", v)} />
          <Field label={t("gr.maxSpectators")}><input className="input" type="number" min={0} max={500} value={value.maxSpectators} onChange={(e) => set("maxSpectators", Math.min(500, Math.max(0, Number(e.target.value) || 0)))} /></Field>
          <Choice label={lk("chat", t("gr.chatSetting"))} disabled={locks.chat !== undefined} value={value.chat} options={(["everyone", "players_during_match", "off"] as const).map((k) => [k, t(`gr.chatPolicies.${k}`)])} onChange={(v) => set("chat", v)} />
          <Choice label={lk("voice", t("gr.voiceSetting"))} disabled={locks.voice !== undefined} value={value.voice} options={(["approval", "open", "friends", "off"] as const).map((k) => [k, t(`gr.voicePolicies.${k}`)])} onChange={(v) => set("voice", v)} />
          <Toggle label={t("gr.spectatorsCanSpeak")} value={value.spectatorsCanSpeak} onChange={(v) => set("spectatorsCanSpeak", v)} />
          <Toggle label={lk("gifts", t("gr.giftsSetting"))} disabled={locks.gifts !== undefined} value={value.gifts} onChange={(v) => set("gifts", v)} />
          <Toggle label={t("gr.effectsSetting")} value={value.effects} onChange={(v) => set("effects", v)} />
          {game.features?.ai && <>
            <Toggle label={t("gr.aiFill")} value={value.aiFill} onChange={(v) => set("aiFill", v)} />
            {value.aiFill && <Choice label={t("gr.aiLevel")} value={value.aiLevel} options={levels.map((k) => [k, t(`gr.levels.${k}`)])} onChange={(v) => set("aiLevel", v)} />}
            {value.aiFill && <Field label={t("gr.aiMax")}><input className="input" type="number" min={0} max={7} value={value.aiMax} onChange={(e) => set("aiMax", Math.min(7, Math.max(0, Number(e.target.value) || 0)))} /></Field>}
          </>}
          <Field label={t("gr.reconnectSec")}><input className="input" type="number" min={15} max={600} value={value.reconnectSec} onChange={(e) => set("reconnectSec", Math.min(600, Math.max(15, Number(e.target.value) || 120)))} /></Field>
          <Choice label={t("gr.absence")} value={value.absence} options={(["forfeit", "ai", "wait"] as const).map((k) => [k, t(`gr.absences.${k}`)])} onChange={(v) => set("absence", v)} />
          {owner && <>
            <Choice label={t("gr.successorPolicy")} value={value.successorPolicy} options={(["moderator", "oldest_member", "none"] as const).map((k) => [k, t(`gr.successorPolicies.${k}`)])} onChange={(v) => set("successorPolicy", v)} />
            {members && members.length > 0 && <Choice label={t("gr.successor")} value={value.successorId ?? ""} options={[["", "—"], ...members.map((m) => [m.id, m.displayName] as [string, string])]} onChange={(v) => set("successorId", v || null)} />}
          </>}
        </div>
      )}
    </div>
  );
}

/** إنشاء غرفة: اللعبة والاسم والخصوصية والإعدادات */
export function CreateRoomModal({ game: preset, onClose }: { game?: string; onClose: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const nav = useNavigate();
  const games = useAsync(loadGames, []);
  const [slug, setSlug] = useState(preset ?? "");
  const [title, setTitle] = useState("");
  const [isPublic, setPublic] = useState(false);
  const [settings, setSettings] = useState<RoomSettings | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pickable = (games.data?.items ?? []).filter((g) => g.features?.rooms && g.meta);
  const game = pickable.find((g) => g.slug === slug) ?? null;
  const base = (g: GameInfo): RoomSettings => ({ ...DEFAULTS, mode: g.meta!.defaultMode, seats: g.meta!.seats[g.meta!.defaultMode]?.[1] ?? 2 });
  const cur = game ? (settings && settings.mode && game.meta!.modes.includes(settings.mode) ? settings : base(game)) : null;
  const create = async () => {
    if (!game || !cur) return;
    if (!title.trim()) { setErr(t("gr.title")); return; }
    setBusy(true); setErr(null);
    try {
      const { successorId: _s, ...rest } = cur;
      const r = await api<RoomFor>("/game-rooms", { body: { game: game.slug, title: title.trim(), isPublic, settings: rest } });
      onClose();
      nav(`/games/rooms/${r.room.id}`);
    } catch (e) { setErr(errorText(e, t)); setBusy(false); }
  };
  return (
    <Modal title={t("gr.createRoom")} onClose={onClose}>
      <Async s={games}>{() => (
        <div className="stack">
          <Field label={t("gr.game")}>
            <select className="input" value={slug} onChange={(e) => { setSlug(e.target.value); setSettings(null); }}>
              <option value="">—</option>
              {pickable.map((g) => <option key={g.slug} value={g.slug}>{L(g.name)}</option>)}
            </select>
          </Field>
          <Field label={t("gr.title")}><input className="input" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></Field>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className={`chip ${!isPublic ? "active" : ""}`} aria-pressed={!isPublic} onClick={() => setPublic(false)}><Icon name="lock" size={14} /> {t("gr.private")}</button>
            <button type="button" className={`chip ${isPublic ? "active" : ""}`} aria-pressed={isPublic} onClick={() => setPublic(true)}><Icon name="globe" size={14} /> {t("gr.public")}</button>
          </div>
          {game && cur && <RoomSettingsFields game={game} value={cur} onChange={setSettings} />}
          {err && <div className="alert alert-error">{err}</div>}
          <button className="btn btn-primary btn-block" disabled={!game || busy} onClick={create}>{busy ? t("common.loading") : t("gr.createRoom")}</button>
        </div>
      )}</Async>
    </Modal>
  );
}

/** عدّاد تنازلي حتى موعد (بدء المباراة التالية) */
export function Countdown({ at, label }: { at: number | string | null; label: (s: number) => string }) {
  const now = useNow(500);
  const s = secondsLeft(at, now);
  return s === null ? null : <span>{label(s)}</span>;
}

/** بحث عن مستخدم بالاسم (يُستخدم في التحدي والشريك والدعوات) */
export function UserSearch({ label, onPick, exclude = [] }: { label: string; onPick: (u: Card) => void; exclude?: string[] }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Card[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) { setItems([]); return; }
    const c = new AbortController();
    const h = setTimeout(() => api<{ items: Card[] }>("/search/users", { query: { q: q.trim(), limit: "8" }, signal: c.signal }).then((r) => setItems(r.items), () => {}), 250);
    return () => { clearTimeout(h); c.abort(); };
  }, [q]);
  return (
    <div className="stack-1">
      <Field label={label}><input className="input" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></Field>
      {items.filter((u) => !exclude.includes(u.id)).map((u) => (
        <button key={u.id} className="card row between" style={{ textAlign: "start", cursor: "pointer", color: "inherit" }} onClick={() => { onPick(u); setQ(""); setItems([]); }}>
          <UserLine u={u} size={32} /><Icon name="plus" size={18} />
        </button>
      ))}
    </div>
  );
}
