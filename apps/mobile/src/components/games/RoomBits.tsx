/**
 * أجزاء مشتركة لغرف اللعب في التطبيق (مثل الويب): بطاقة الغرفة، الدخول بالرمز، إعدادات الغرفة ونموذج إنشائها،
 * العدّ التنازلي، والبحث عن مستخدم لاختياره (دعوة، تحدٍّ، شريك).
 */
import { useEffect, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { router } from "expo-router";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { useAsync } from "../../lib/useAsync";
import { AI_LEVELS, ROTATIONS, TIME_CONTROLS, loadGames, secondsLeft, useLocalized, useNow, type Card as UserCard, type GameInfo, type Loc, type RoomFor, type RoomListItem, type RoomSettings, type TimeControl } from "../../lib/games";
import { C, F, FONT, R, S } from "../../lib/theme";
import { Avatar, Button, Card, Chip, ErrorState, Field, IconButton, Loading, Notice, Row, Sheet, Txt } from "../ui";
import { Icon } from "../Icon";
import { QuizPicker } from "./Quiz";
import { Pill } from "./Pill";

export function RoomCard({ r }: { r: RoomListItem }) {
  const { t } = useI18n();
  const L = useLocalized();
  return (
    <Pressable onPress={() => router.push(`/games/rooms/${r.id}`)} accessibilityRole="button" accessibilityLabel={r.title}>
      <Card style={{ gap: S(1) }}>
        <Row style={{ justifyContent: "space-between" }}>
          <Txt variant="bold" numberOfLines={1} style={{ flex: 1 }}>{r.title}</Txt>
          {r.playing ? <Pill tone="success" text={t("gr.liveMatch")} /> : <Pill text={t("gr.idle")} />}
        </Row>
        <Txt variant="faint">{r.gameName ? L(r.gameName) : t(`games.names.${r.game}`)} · {t(`gr.modes.${r.mode}`)}</Txt>
        <Row gap={0.5} style={{ flexWrap: "wrap" }}>
          <Pill tone={r.isPublic ? "blue" : "default"} icon={r.isPublic ? "globe" : "lock"} text={r.isPublic ? t("gr.public") : t("gr.private")} />
          {r.status === "locked" && <Pill tone="gold" text={t("gr.locked")} />}
          <Pill text={t("gr.membersN", { n: r.members })} />
          {r.present > 0 && <Pill tone="purple" text={`${t("gr.here")}: ${r.present}`} />}
          {r.myRole === "owner" && <Pill tone="gold" text={t("gr.owner")} />}
          {r.myRole === "moderator" && <Pill tone="gold" text={t("gr.moderator")} />}
          {r.myState === "invited" && <Pill tone="success" text={t("gr.invitedYou")} />}
          {r.myState === "requested" && <Pill text={t("gr.requested")} />}
        </Row>
        {r.owner && <Row gap={0.75}><Avatar uri={r.owner.avatarUrl} name={r.owner.displayName} size={20} /><Txt variant="faint">{r.owner.displayName}</Txt></Row>}
      </Card>
    </Pressable>
  );
}

type Found = { room: { id: string; title: string; game: string; gameName: Loc; owner: UserCard; isPublic: boolean; members: number; joinPolicy: string }; myState: string | null };
/** الدخول برمز الغرفة: يعرض الغرفة أولاً ثم ينضم (معرفة الرمز تعادل الدعوة ما لم تكن الغرفة بالطلب فقط) */
export function JoinByCode() {
  const { t } = useI18n();
  const L = useLocalized();
  const [code, setCode] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const find = async () => {
    setErr(null); setFound(null);
    const c = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(c)) { setErr(t("gr.enterCode")); return; }
    setBusy(true);
    try { setFound(await api<Found>(`/game-rooms/code/${c}`)); }
    catch (e) { setErr(errorText(e, t)); }
    finally { setBusy(false); }
  };
  const join = async () => {
    if (!found) return;
    setBusy(true); setErr(null);
    try {
      if (found.myState !== "member") await api<RoomFor>(`/game-rooms/${found.room.id}/join`, { body: { code: code.trim().toUpperCase() } });
      router.push(`/games/rooms/${found.room.id}`);
      setFound(null); setCode("");
    } catch (e) { setErr(errorText(e, t)); }
    finally { setBusy(false); }
  };
  return (
    <View style={{ gap: S(1) }}>
      <Txt variant="label">{t("gr.joinByCode")}</Txt>
      <Row gap={1}>
        <View style={{ flex: 1 }}>
          <Field value={code} maxLength={6} placeholder="ABC123" accessibilityLabel={t("gr.code")} autoCapitalize="characters" autoCorrect={false} returnKeyType="search"
            onChangeText={(x) => setCode(x.toUpperCase().replace(/[^A-Z0-9]/g, ""))} onSubmitEditing={find} style={{ letterSpacing: 3, textAlign: "center", writingDirection: "ltr" }} />
        </View>
        <Button small kind="secondary" title={t("gr.find")} disabled={busy} onPress={find} />
      </Row>
      {err && <Notice text={err} />}
      {found && (
        <Card style={{ gap: S(1) }}>
          <Txt variant="bold">{found.room.title}</Txt>
          <Txt variant="faint">{L(found.room.gameName)} · {found.room.owner?.displayName} · {t("gr.membersN", { n: found.room.members })}</Txt>
          <Button small loading={busy} title={found.myState === "member" ? t("gr.enter") : found.room.joinPolicy === "request" ? t("gr.requestJoin") : t("gr.join")} onPress={join} />
        </Card>
      )}
    </View>
  );
}

export const ROOM_DEFAULTS: Omit<RoomSettings, "mode" | "seats"> = {
  rotation: "winner_stays", allowPartners: true, queueJoin: "both", autoStart: true, joinPolicy: "request", spectators: "everyone", maxSpectators: 100,
  chat: "everyone", voice: "approval", spectatorsCanSpeak: false, gifts: true, effects: true, aiFill: false, aiLevel: "medium", aiMax: 1,
  reconnectSec: 120, timeControl: "10+0", absence: "forfeit", successorId: null, successorPolicy: "moderator",
};

/** اختيار واحد من عدة قيم (كبسولات بدل القائمة المنسدلة) */
/** اختيار نظام وقت الشطرنج (الدقائق + الزيادة بعد كل نقلة) */
export function TimeControlPicker({ value, onChange }: { value: TimeControl; onChange: (v: TimeControl) => void }) {
  const { t } = useI18n();
  return (
    <View style={{ gap: S(0.5) }} testID="time-control">
      <Choice label={t("games.chess.timeControl")} value={value} options={TIME_CONTROLS.map((k) => [k, k === "none" ? t("games.chess.noClock") : k])} onChange={onChange} />
      <Txt variant="faint">{t("games.chess.timeHint")}</Txt>
    </View>
  );
}

export function Choice<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <View style={{ gap: S(0.75), opacity: disabled ? 0.5 : 1 }} accessibilityLabel={label}>
      <Txt variant="label">{label}</Txt>
      <Row gap={0.75} style={{ flexWrap: "wrap" }}>
        {options.map(([k, l]) => <Chip key={k} label={l} active={value === k} onPress={disabled ? undefined : () => onChange(k)} />)}
      </Row>
    </View>
  );
}
export function Toggle({ label, value, onChange, disabled }: { label: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <Row style={{ justifyContent: "space-between", minHeight: 44, opacity: disabled ? 0.5 : 1 }}>
      <Txt variant="small" style={{ flex: 1 }}>{label}</Txt>
      <Switch value={value} disabled={disabled} onValueChange={onChange} accessibilityLabel={label} trackColor={{ true: C.purple, false: C.surface3 }} thumbColor="#fff" />
    </Row>
  );
}
const LOCK_LABELS = { chat: "gr.chatSetting", voice: "gr.voiceSetting", spectators: "gr.spectatorsSetting", gifts: "gr.giftsSetting" } as const;
/** رقم ضمن حدود بزري زيادة ونقصان (أسهل من لوحة المفاتيح على الهاتف) */
export function Stepper({ label, value, min, max, step = 1, onChange, disabled }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; disabled?: boolean }) {
  const btn = (txt: string, next: number, off: boolean, a11y: string) => (
    <Pressable accessibilityRole="button" accessibilityLabel={a11y} disabled={off || disabled} onPress={() => onChange(Math.min(max, Math.max(min, next)))}
      style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? C.surface3 : C.surface2, borderWidth: 1, borderColor: C.border, opacity: off || disabled ? 0.4 : 1 })}>
      <Text style={{ color: C.text, fontFamily: FONT.bold, fontSize: F.lg }}>{txt}</Text>
    </Pressable>
  );
  return (
    <Row style={{ justifyContent: "space-between", minHeight: 44 }}>
      <Txt variant="small" style={{ flex: 1 }}>{label}</Txt>
      <Row gap={1}>
        {btn("−", value - step, value <= min, `${label} −`)}
        <Txt variant="bold" style={{ minWidth: 36, textAlign: "center" }} accessibilityLabel={`${label}: ${value}`}>{value}</Txt>
        {btn("+", value + step, value >= max, `${label} +`)}
      </Row>
    </Row>
  );
}

/** حقول إعدادات الغرفة (للإنشاء والتعديل). lockShape: لا يتغير النمط وعدد اللاعبين أثناء مباراة */
export function RoomSettingsFields({ game, value, onChange, lockShape, owner, members }: { game: GameInfo; value: RoomSettings; onChange: (v: RoomSettings) => void; lockShape?: boolean; owner?: boolean; members?: UserCard[] }) {
  const { t, locale } = useI18n();
  const [adv, setAdv] = useState(false);
  const set = <K extends keyof RoomSettings>(k: K, v: RoomSettings[K]) => onChange({ ...value, [k]: v });
  const modes = game.meta?.modes ?? ["1v1"];
  const range = game.meta?.seats[value.mode] ?? [2, 2];
  const levels = game.features?.aiLevels ?? AI_LEVELS;
  // ما قفلته إدارة المنصة يظهر معطّلاً مع ملاحظة (والخادم يرفض تغييره على أي حال)
  const locks = value.adminLocks ?? {};
  const locked = (Object.keys(LOCK_LABELS) as (keyof typeof LOCK_LABELS)[]).filter((k) => locks[k] !== undefined);
  const lk = (k: keyof typeof LOCK_LABELS, l: string) => (locks[k] !== undefined ? `${l} · ${t("gr.lockedByAdmin")}` : l);
  return (
    <View style={{ gap: S(1.5) }}>
      {locked.length > 0 && <Notice kind="info" text={t("gr.adminLockedNote", { list: locked.map((k) => t(LOCK_LABELS[k])).join(locale === "ar" ? "، " : ", ") })} />}
      {modes.length > 1 && <Choice label={t("gr.mode")} value={value.mode} disabled={lockShape} options={modes.map((m) => [m, t(`gr.modes.${m}`)])}
        onChange={(m) => { const r = game.meta?.seats[m] ?? [2, 2]; onChange({ ...value, mode: m, seats: Math.min(r[1], Math.max(r[0], value.seats)) }); }} />}
      {range[0] !== range[1] && <Stepper label={t("gr.seats")} value={value.seats} min={range[0]} max={range[1]} disabled={lockShape} onChange={(v) => set("seats", v)} />}
      {lockShape && <Txt variant="faint">{t("gr.lockedDuringMatch")}</Txt>}
      <Choice label={t("gr.joinPolicy")} value={value.joinPolicy} options={(["open", "request", "invite"] as const).map((k) => [k, t(`gr.joinPolicies.${k}`)])} onChange={(v) => set("joinPolicy", v)} />
      <Choice label={t("gr.rotation")} value={value.rotation} options={ROTATIONS.map((k) => [k, t(`gr.rotations.${k}`)])} onChange={(v) => set("rotation", v)} />
      <Toggle label={t("gr.autoStart")} value={value.autoStart} onChange={(v) => set("autoStart", v)} />
      {game.slug === "chess" && <TimeControlPicker value={value.timeControl ?? "10+0"} onChange={(v) => set("timeControl", v)} />}
      {game.slug === "quiz" && <QuizPicker value={{ category: value.quizCategory ?? null, difficulty: value.quizDifficulty ?? null }} onChange={(v) => onChange({ ...value, quizCategory: v.category, quizDifficulty: v.difficulty })} />}
      <Button small kind="ghost" icon="sliders" title={t("gr.advanced")} onPress={() => setAdv(!adv)} accessibilityState={{ expanded: adv }} style={{ alignSelf: "flex-start" }} />
      {adv && (
        <View style={{ gap: S(1.5) }}>
          <Choice label={t("gr.queueJoin")} value={value.queueJoin} options={(["both", "single", "pair"] as const).map((k) => [k, t(`gr.queueJoins.${k}`)])} onChange={(v) => onChange({ ...value, queueJoin: v, allowPartners: v !== "single" })} />
          <Choice label={lk("spectators", t("gr.spectatorsSetting"))} disabled={locks.spectators !== undefined} value={value.spectators} options={(["everyone", "members", "off"] as const).map((k) => [k, t(`gr.spectatorPolicies.${k}`)])} onChange={(v) => set("spectators", v)} />
          <Stepper label={t("gr.maxSpectators")} value={value.maxSpectators} min={0} max={500} step={10} onChange={(v) => set("maxSpectators", v)} />
          <Choice label={lk("chat", t("gr.chatSetting"))} disabled={locks.chat !== undefined} value={value.chat} options={(["everyone", "players_during_match", "off"] as const).map((k) => [k, t(`gr.chatPolicies.${k}`)])} onChange={(v) => set("chat", v)} />
          <Choice label={lk("voice", t("gr.voiceSetting"))} disabled={locks.voice !== undefined} value={value.voice} options={(["approval", "open", "friends", "off"] as const).map((k) => [k, t(`gr.voicePolicies.${k}`)])} onChange={(v) => set("voice", v)} />
          <Toggle label={t("gr.spectatorsCanSpeak")} value={value.spectatorsCanSpeak} onChange={(v) => set("spectatorsCanSpeak", v)} />
          <Toggle label={lk("gifts", t("gr.giftsSetting"))} disabled={locks.gifts !== undefined} value={value.gifts} onChange={(v) => set("gifts", v)} />
          <Toggle label={t("gr.effectsSetting")} value={value.effects} onChange={(v) => set("effects", v)} />
          {game.features?.ai && <>
            <Toggle label={t("gr.aiFill")} value={value.aiFill} onChange={(v) => set("aiFill", v)} />
            {value.aiFill && <Choice label={t("gr.aiLevel")} value={value.aiLevel} options={levels.map((k) => [k, t(`gr.levels.${k}`)])} onChange={(v) => set("aiLevel", v)} />}
            {value.aiFill && <Stepper label={t("gr.aiMax")} value={value.aiMax} min={0} max={7} onChange={(v) => set("aiMax", v)} />}
          </>}
          <Stepper label={t("gr.reconnectSec")} value={value.reconnectSec} min={15} max={600} step={15} onChange={(v) => set("reconnectSec", v)} />
          <Choice label={t("gr.absence")} value={value.absence} options={(["forfeit", "ai", "wait"] as const).map((k) => [k, t(`gr.absences.${k}`)])} onChange={(v) => set("absence", v)} />
          {owner && <>
            <Choice label={t("gr.successorPolicy")} value={value.successorPolicy} options={(["moderator", "oldest_member", "none"] as const).map((k) => [k, t(`gr.successorPolicies.${k}`)])} onChange={(v) => set("successorPolicy", v)} />
            {members && members.length > 0 && <Choice label={t("gr.successor")} value={value.successorId ?? ""} options={[["", "—"], ...members.map((m) => [m.id, m.displayName] as [string, string])]} onChange={(v) => set("successorId", v || null)} />}
          </>}
        </View>
      )}
    </View>
  );
}

/** إنشاء غرفة: اللعبة والاسم والخصوصية والإعدادات */
export function CreateRoomSheet({ game: preset, onClose }: { game?: string; onClose: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const games = useAsync(loadGames, []);
  const [slug, setSlug] = useState(preset ?? "");
  const [title, setTitle] = useState("");
  const [isPublic, setPublic] = useState(false);
  const [settings, setSettings] = useState<RoomSettings | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pickable = (games.data?.items ?? []).filter((g) => g.features?.rooms && g.meta);
  const game = pickable.find((g) => g.slug === slug) ?? null;
  const base = (g: GameInfo): RoomSettings => ({ ...ROOM_DEFAULTS, mode: g.meta!.defaultMode, seats: g.meta!.seats[g.meta!.defaultMode]?.[1] ?? 2 });
  const cur = game ? (settings && settings.mode && game.meta!.modes.includes(settings.mode) ? settings : base(game)) : null;
  const create = async () => {
    if (!game || !cur) return;
    if (!title.trim()) { setErr(t("gr.title")); return; }
    setBusy(true); setErr(null);
    try {
      const { successorId: _s, ...rest } = cur;
      const r = await api<RoomFor>("/game-rooms", { body: { game: game.slug, title: title.trim(), isPublic, settings: rest } });
      onClose();
      router.push(`/games/rooms/${r.room.id}`);
    } catch (e) { setErr(errorText(e, t)); setBusy(false); }
  };
  return (
    <Sheet title={t("gr.createRoom")} onClose={onClose}>
      {games.error ? <ErrorState error={games.error} onRetry={games.reload} /> : !games.data ? <Loading /> : <>
        <Choice label={t("gr.game")} value={slug} options={pickable.map((g) => [g.slug, L(g.name)])} onChange={(v) => { setSlug(v); setSettings(null); }} />
        <Field label={t("gr.title")} value={title} maxLength={80} onChangeText={setTitle} />
        <Row gap={0.75}>
          <Chip icon="lock" label={t("gr.private")} active={!isPublic} onPress={() => setPublic(false)} />
          <Chip icon="globe" label={t("gr.public")} active={isPublic} onPress={() => setPublic(true)} />
        </Row>
        {game && cur && <RoomSettingsFields game={game} value={cur} onChange={setSettings} />}
        {err && <Notice text={err} />}
        <Button title={t("gr.createRoom")} loading={busy} disabled={!game || busy} onPress={create} full />
      </>}
    </Sheet>
  );
}

/** عدّاد تنازلي حتى موعد (بدء المباراة التالية) */
export function Countdown({ at, label }: { at: number | string | null; label: (s: number) => string }) {
  const now = useNow(500);
  const s = secondsLeft(at, now);
  return s === null ? null : <Txt variant="bold">{label(s)}</Txt>;
}

/** بحث عن مستخدم بالاسم (التحدي والشريك والدعوات): قائمة نتائج قصيرة داخل اللوحة نفسها */
export function PeoplePicker({ label, onPick, exclude = [] }: { label: string; onPick: (u: UserCard) => void; exclude?: string[] }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  // النتيجة مرتبطة بالنص الذي طُلبت له: ما دام النص الحالي بلا نتيجة فالبحث جارٍ
  const [res, setRes] = useState<{ q: string; items: UserCard[]; error: unknown }>({ q: "", items: [], error: null });
  const query = q.trim();
  const active = query.length >= 2;
  useEffect(() => {
    if (query.length < 2) return;
    const c = new AbortController();
    const h = setTimeout(() => {
      api<{ items: UserCard[] }>("/search/users", { query: { q: query, limit: "8" }, signal: c.signal })
        .then((r) => setRes({ q: query, items: r.items, error: null }), (e) => { if (!c.signal.aborted) setRes({ q: query, items: [], error: e }); });
    }, 250);
    return () => { clearTimeout(h); c.abort(); };
  }, [query]);
  const ready = active && res.q === query;
  const shown = ready ? res.items.filter((u) => !exclude.includes(u.id)) : [];
  return (
    <View style={{ gap: S(1) }}>
      <Field label={label} value={q} onChangeText={setQ} autoCapitalize="none" autoCorrect={false} icon="search" />
      {active && !ready && <Txt variant="faint">{t("common.loading")}</Txt>}
      {ready && res.error ? <Notice text={errorText(res.error, t)} /> : null}
      {ready && !res.error && shown.length === 0 && <Txt variant="faint">{t("explore.noResults")}</Txt>}
      {shown.map((u) => (
        <Pressable key={u.id} accessibilityRole="button" accessibilityLabel={u.displayName} onPress={() => { onPick(u); setQ(""); }}
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: S(1.5), padding: S(1), borderRadius: R.md, backgroundColor: pressed ? C.surface2 : "transparent" })}>
          <Avatar uri={u.avatarUrl} name={u.displayName} size={36} />
          <View style={{ flex: 1 }}><Txt variant="bold" numberOfLines={1}>{u.displayName}</Txt><Txt variant="faint" numberOfLines={1}>@{u.username}</Txt></View>
          <Icon name="plus" size={18} color={C.violet} />
        </Pressable>
      ))}
    </View>
  );
}

/** مستخدم تم اختياره (شريك، خصم) مع زر لإزالته */
export function PickedUser({ u, label, onRemove }: { u: UserCard; label: string; onRemove: () => void }) {
  const { t } = useI18n();
  return (
    <Card style={{ flexDirection: "row", alignItems: "center", gap: S(1.25) }}>
      <Avatar uri={u.avatarUrl} name={u.displayName} size={32} />
      <View style={{ flex: 1 }}>
        <Txt variant="faint">{label}</Txt>
        <Txt variant="bold" numberOfLines={1}>{u.displayName}</Txt>
      </View>
      <IconButton name="x" label={`${t("common.cancel")} · ${u.displayName}`} onPress={onRemove} />
    </Card>
  );
}
