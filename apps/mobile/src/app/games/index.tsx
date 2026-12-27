/**
 * صفحة الألعاب في التطبيق (نفس صفحة الويب): الألعاب وطرق اللعب (ضد الذكاء الاصطناعي، مطابقة سريعة، تحدٍّ، غرفة، فردي)،
 * والمباريات الجارية، والغرف، وسجل المباريات، والإحصاءات، والصدارة، والإنجازات، والمسابقات.
 */
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { fmtNum } from "@whsto/i18n";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { getSocket } from "../../lib/realtime";
import { useAsync } from "../../lib/useAsync";
import { loadGames, maxSeats, useLocalized, useNow, useRefocus, type AiLevel, type Card as UserCard, type GameInfo, type GameMode, type Loc, type MatchView, type RoomListItem, type TimeControl } from "../../lib/games";
import { C, R, S } from "../../lib/theme";
import { Button, Card, Chip, Empty, ErrorState, Gradient, Header, Loading, Notice, Row, Screen, Sheet, Txt, useToast } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { Achievements, Leaderboard, XpBadge } from "../../components/games/Progress";
import { Competitions } from "../../components/games/Competitions";
import { Pill } from "../../components/games/Pill";
import { Choice, CreateRoomSheet, JoinByCode, PeoplePicker, PickedUser, RoomCard, Stepper, TimeControlPicker } from "../../components/games/RoomBits";
import { QuizPicker, QuizSoloSheet, SuggestQuestionSheet, quizBody, type QuizChoice } from "../../components/games/Quiz";
import { ChallengeForm } from "../../components/games/Challenge";

type TabKey = "play" | "rooms" | "matches" | "stats" | "board" | "achievements" | "competitions";
const TABS: TabKey[] = ["play", "rooms", "matches", "stats", "board", "achievements", "competitions"];
const asTab = (v: unknown): TabKey | null => (TABS.includes(v as TabKey) ? (v as TabKey) : null);

export default function Games() {
  const { t, rtl } = useI18n();
  // التبويب جزء من الرابط (مثل ?tab= في الموقع): الرجوع من غرفة (طرد أو إغلاق) يفتح تبويب الغرف مباشرة
  const params = useLocalSearchParams<{ tab?: string }>();
  const tab = asTab(params.tab) ?? "play";
  const setTab = (k: TabKey) => router.setParams({ tab: k });
  const labels: Record<TabKey, string> = {
    play: t("games.play"), rooms: t("gr.rooms"), matches: t("games.matches"), stats: t("gr.stats"),
    board: t("games.leaderboard"), achievements: t("games.achievements"), competitions: t("games.competitions"),
  };
  return (
    <Screen>
      <Header title={t("games.title")} onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
      {/* سبعة تبويبات: شريط أفقي يُمرَّر بدل أن يأخذ عدة أسطر من الشاشة */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ direction: rtl ? "rtl" : "ltr", flexGrow: 0 }}
        contentContainerStyle={{ paddingHorizontal: S(2), paddingBottom: S(1), gap: S(1) }} accessibilityRole="tablist">
        {TABS.map((k) => <Chip key={k} label={labels[k]} active={tab === k} onPress={() => setTab(k)} />)}
      </ScrollView>
      <View style={{ flex: 1 }}>
        {tab === "play" && <GameList />}
        {tab === "rooms" && <RoomsTab />}
        {tab === "matches" && <Matches />}
        {tab === "stats" && <Stats />}
        {tab === "board" && <Leaderboard />}
        {tab === "achievements" && <Achievements />}
        {tab === "competitions" && <Competitions />}
      </View>
    </Screen>
  );
}

type ActiveGame = { id: string; game: string; status: string; kind: string; roomId: string | null; mode: GameMode; seat: number | null; myState: string | undefined; players: (UserCard & { seat: number })[] };
/** المباريات الجارية: للعودة إليها بعد إغلاق التطبيق أو انقطاع الاتصال، وقبول الدعوات */
function ActiveGames() {
  const { t } = useI18n();
  const s = useAsync(() => api<{ items: ActiveGame[] }>("/me/active-games"), []);
  useRefocus(s.reload);
  useEffect(() => {
    const so = getSocket();
    const h = () => s.reload();
    so?.on("mm:found", h);
    so?.on("game:invite", h);
    return () => { so?.off("mm:found", h); so?.off("game:invite", h); };
  }, [s.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s.data?.items.length) return null;
  return (
    <Card style={{ gap: S(1) }}>
      <Txt variant="label">{t("gr.activeGames")}</Txt>
      {s.data.items.map((g) => {
        const label = g.myState === "invited" ? t("games.accept") : t("gr.resumeGame");
        return (
          <Pressable key={g.id} accessibilityRole="button" accessibilityLabel={`${t(`games.names.${g.game}`)} · ${label}`}
            onPress={() => router.push(g.roomId ? `/games/rooms/${g.roomId}` : `/games/${g.id}`)}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: S(1), paddingVertical: S(0.75), opacity: pressed ? 0.7 : 1 })}>
            <View style={{ flex: 1 }}>
              <Txt variant="bold">{t(`games.names.${g.game}`)}</Txt>
              <Txt variant="faint" numberOfLines={1}>{g.players.map((p) => p.displayName).join("، ")}</Txt>
            </View>
            <View style={{ paddingHorizontal: S(1.5), paddingVertical: S(0.75), borderRadius: R.pill, backgroundColor: C.purple }}>
              <Txt variant="small" style={{ color: "#fff" }}>{label}</Txt>
            </View>
          </Pressable>
        );
      })}
    </Card>
  );
}

type Modal = null | { kind: "ai" | "quick" | "challenge" | "room"; game: GameInfo };
function GameList() {
  const { t } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const s = useAsync(loadGames, []);
  const [modal, setModal] = useState<Modal>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [quizSolo, setQuizSolo] = useState(false);
  const [suggest, setSuggest] = useState(false);
  const solo = async (g: GameInfo, quiz?: QuizChoice) => {
    setBusy(g.slug);
    try { const r = await api<{ session: MatchView }>(`/games/${g.slug}/solo`, { body: quiz ? { quiz: quizBody(quiz) } : {} }); setQuizSolo(false); router.push(`/games/${r.session.id}`); }
    catch (e) { toast(errorText(e, t)); }
    finally { setBusy(null); }
  };
  if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />;
  if (!s.data) return <Loading />;
  return (
    <>
      <FlatList data={s.data.items} keyExtractor={(g) => g.id} contentContainerStyle={{ padding: S(2), gap: S(1.5) }}
        ListHeaderComponent={<View style={{ gap: S(1.5) }}><XpBadge /><ActiveGames /></View>}
        ListEmptyComponent={<Empty icon="game" title={t("common.empty")} />}
        renderItem={({ item: g }) => {
          const f = g.features;
          const sub = g.meta ? g.meta.modes.map((x) => t(`gr.modes.${x}`)).join(" · ") : g.maxPlayers > 1 ? t("games.multi") : t("games.solo");
          return (
            <Card style={{ gap: S(1.25) }}>
              <Row gap={1.5}>
                <Gradient style={{ width: 52, height: 52, borderRadius: R.md, alignItems: "center", justifyContent: "center" }}><Icon name="game" color="#fff" size={26} /></Gradient>
                <View style={{ flex: 1 }}>
                  <Txt variant="bold">{L(g.name)}</Txt>
                  <Txt variant="muted">{sub}</Txt>
                </View>
                {!g.meta && g.slug !== "reflex" && <Pill text={t("common.soon")} />}
              </Row>
              {!g.meta ? (g.slug === "reflex" && <Button small title={t("games.play")} onPress={() => router.push("/games/reflex")} style={{ alignSelf: "flex-start" }} />) : (
                <Row gap={0.75} style={{ flexWrap: "wrap" }}>
                  {f?.ai && <Button small icon="spark" title={t("gr.vsAi")} onPress={() => setModal({ kind: "ai", game: g })} />}
                  {f?.matchmaking && <Button small kind="secondary" icon="search" title={t("gr.quickMatch")} onPress={() => setModal({ kind: "quick", game: g })} />}
                  {maxSeats(g) > 1 && <Button small kind="secondary" icon="users" title={t("games.challenge")} onPress={() => setModal({ kind: "challenge", game: g })} />}
                  {f?.rooms && <Button small kind="secondary" icon="plus" title={t("gr.createRoom")} onPress={() => setModal({ kind: "room", game: g })} />}
                  {f?.solo && g.slug !== "reflex" && <Button small kind="ghost" title={t("gr.solo")} loading={busy === g.slug} disabled={busy === g.slug} onPress={() => (g.slug === "quiz" ? setQuizSolo(true) : solo(g))} />}
                  {g.slug === "quiz" && <Button small kind="ghost" icon="edit" title={t("quiz.suggest")} onPress={() => setSuggest(true)} />}
                  {g.slug === "reflex" && <Button small kind="ghost" title={t("gr.solo")} onPress={() => router.push("/games/reflex")} />}
                </Row>
              )}
            </Card>
          );
        }} />
      {modal?.kind === "ai" && <AiSheet game={modal.game} onClose={() => setModal(null)} />}
      {modal?.kind === "quick" && <QuickMatchSheet game={modal.game} onClose={() => setModal(null)} />}
      {modal?.kind === "challenge" && <ChallengeSheet game={modal.game} onClose={() => setModal(null)} />}
      {modal?.kind === "room" && <CreateRoomSheet game={modal.game.slug} onClose={() => setModal(null)} />}
      {quizSolo && <QuizSoloSheet busy={busy === "quiz"} onClose={() => setQuizSolo(false)} onStart={(v) => { const g = s.data?.items.find((x) => x.slug === "quiz"); if (g) void solo(g, v); }} />}
      {suggest && <SuggestQuestionSheet onClose={() => setSuggest(false)} />}
    </>
  );
}

/** اللعب ضد الذكاء الاصطناعي: المستوى والنمط وعدد اللاعبين الآليين (في اللعب الجماعي) */
function AiSheet({ game, onClose }: { game: GameInfo; onClose: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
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
    try {
      const r = await api<{ session: MatchView }>(`/games/${game.slug}/ai`, { body: { level, mode, aiCount: mode === "ffa" ? Math.min(count, max) : undefined, timeControl: game.slug === "chess" ? tc : undefined, quiz: game.slug === "quiz" ? quizBody(quiz) : undefined } });
      onClose();
      router.push(`/games/${r.session.id}`);
    } catch (e) { setErr(errorText(e, t)); setBusy(false); }
  };
  return (
    <Sheet title={`${t("gr.vsAi")} · ${L(game.name)}`} onClose={onClose}>
      <Choice label={t("gr.aiLevel")} value={level} options={levels.map((l) => [l, t(`gr.levels.${l}`)])} onChange={setLevel} />
      {modes.length > 1 && <Choice label={t("gr.mode")} value={mode} options={modes.map((x) => [x, t(`gr.modes.${x}`)])} onChange={setMode} />}
      {mode === "ffa" && max > 1 && <Stepper label={t("gr.aiCount")} value={Math.min(count, max)} min={1} max={max} onChange={setCount} />}
      {game.slug === "chess" && <TimeControlPicker value={tc} onChange={setTc} />}
      {game.slug === "quiz" && <QuizPicker value={quiz} onChange={setQuiz} />}
      {mode === "2v2" && <Txt variant="muted">{t("gr.modes.2v2")}: {t("gr.aiPlayer", { level: t(`gr.levels.${level}`) })} ×3</Txt>}
      <Txt variant="faint">{t("gr.aiNote")}</Txt>
      {err && <Notice text={err} />}
      <Button full title={t("games.play")} loading={busy} disabled={busy} onPress={start} />
    </Sheet>
  );
}

type Ticket = { id: string; status: "searching" | "matched" | "cancelled" | "expired"; sessionId: string | null; createdAt: string; mode: GameMode };
/** المطابقة السريعة: خصم بمستوى قريب. الخادم يبلغ بالعثور عليه لحظياً، ونسأله دورياً احتياطاً */
function QuickMatchSheet({ game, onClose }: { game: GameInfo; onClose: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const modes = (game.meta?.modes ?? ["1v1"]).filter((m) => m !== "ffa" || (game.meta?.seats.ffa?.[1] ?? 0) >= 2);
  const [mode, setMode] = useState<GameMode>(modes.includes(game.meta?.defaultMode ?? "1v1") ? game.meta!.defaultMode : modes[0]);
  const [partner, setPartner] = useState<UserCard | null>(null);
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = useNow(1000);
  const searching = ticket?.status === "searching";
  // الحدث اللحظي والسؤال الدوري قد يصلان معاً: تُفتح المباراة مرة واحدة فقط
  const went = useRef(false);
  const go = (sid: string) => { if (went.current) return; went.current = true; onClose(); router.push(`/games/${sid}`); };
  useEffect(() => {
    if (!searching) return;
    const so = getSocket();
    const found = (p: { sessionId: string }) => go(p.sessionId);
    const expired = () => setTicket((x) => (x ? { ...x, status: "expired" } : x));
    so?.on("mm:found", found);
    so?.on("mm:expired", expired);
    const poll = setInterval(async () => {
      const r = await api<{ ticket: Ticket | null }>("/matchmaking").catch(() => null);
      if (r?.ticket?.sessionId) go(r.ticket.sessionId);
      else if (r?.ticket && r.ticket.status !== "searching") setTicket(r.ticket);
    }, 5000);
    return () => { so?.off("mm:found", found); so?.off("mm:expired", expired); clearInterval(poll); };
  }, [searching]); // eslint-disable-line react-hooks/exhaustive-deps
  const search = async () => {
    setErr(null); setBusy(true);
    try {
      const r = await api<{ ticket: Ticket; sessionId: string | null }>("/matchmaking", { body: { game: game.slug, mode, partnerId: mode === "2v2" ? partner?.id : undefined } });
      if (r.sessionId) go(r.sessionId); else setTicket(r.ticket);
    } catch (e) { setErr(errorText(e, t)); }
    finally { setBusy(false); }
  };
  const cancel = async () => { await api("/matchmaking", { method: "DELETE" }).catch(() => {}); setTicket(null); };
  // إغلاق اللوحة أثناء البحث يلغي التذكرة حتى لا يُطابَق المستخدم وهو خارجها
  const close = () => { if (searching) void cancel(); onClose(); };
  const waited = ticket ? Math.max(0, Math.floor((now - new Date(ticket.createdAt).getTime()) / 1000)) : 0;
  return (
    <Sheet title={`${t("gr.quickMatch")} · ${L(game.name)}`} onClose={close}>
      {searching ? (
        <View style={{ alignItems: "center", gap: S(1.5), paddingVertical: S(2) }} accessibilityLiveRegion="polite">
          <ActivityIndicator color={C.violet} size="large" />
          <Txt variant="title">{t("gr.searching")}</Txt>
          <Txt variant="muted">{t("gr.searchingFor", { s: waited })}</Txt>
          <Button kind="ghost" title={t("gr.cancelSearch")} onPress={cancel} />
        </View>
      ) : (
        <>
          {ticket?.status === "expired" && <Notice kind="info" text={t("gr.searchExpired")} />}
          {modes.length > 1 && <Choice label={t("gr.mode")} value={mode} options={modes.map((x) => [x, t(`gr.modes.${x}`)])} onChange={setMode} />}
          {mode === "2v2" && (partner
            ? <PickedUser u={partner} label={t("gr.partner")} onRemove={() => setPartner(null)} />
            : <PeoplePicker label={t("gr.partnerOptional")} onPick={setPartner} />)}
          {err && <Notice text={err} />}
          <Button full title={t("gr.quickMatch")} loading={busy} disabled={busy} onPress={search} />
        </>
      )}
    </Sheet>
  );
}

/** تحدي أصدقاء: نفس نموذج شاشة التحدي داخل لوحة */
function ChallengeSheet({ game, onClose }: { game: GameInfo; onClose: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  return (
    <Sheet title={`${t("games.challenge")} · ${L(game.name)}`} onClose={onClose}>
      <ChallengeForm game={game} onCreated={(id) => { onClose(); router.push(`/games/${id}`); }} />
    </Sheet>
  );
}

function RoomsTab() {
  const { t } = useI18n();
  const L = useLocalized();
  const games = useAsync(loadGames, []);
  const [game, setGame] = useState("");
  const [create, setCreate] = useState(false);
  const mine = useAsync(() => api<{ items: RoomListItem[] }>("/game-rooms", { query: { scope: "mine" } }), []);
  const pub = useAsync(() => api<{ items: RoomListItem[] }>("/game-rooms", { query: { scope: "public", game: game || undefined } }), [game]);
  // العودة من غرفة تحدّث القائمتين (عضوية جديدة، غرفة أغلقت)
  useRefocus(() => { mine.reload(); pub.reload(); });
  const list = (s: typeof mine, emptyIcon: string, emptyTitle: string) =>
    s.error ? <ErrorState error={s.error} onRetry={s.reload} /> : !s.data ? <Loading /> : s.data.items.length === 0 ? <Empty icon={emptyIcon} title={emptyTitle} />
      : <View style={{ gap: S(1) }}>{s.data.items.map((r) => <RoomCard key={r.id} r={r} />)}</View>;
  return (
    <ScrollView contentContainerStyle={{ padding: S(2), gap: S(2) }} keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={(mine.loading && !!mine.data) || (pub.loading && !!pub.data)} onRefresh={() => { mine.reload(); pub.reload(); }} tintColor={C.violet} />}>
      <Card style={{ gap: S(1.5) }}>
        <JoinByCode />
        <Button icon="plus" title={t("gr.createRoom")} onPress={() => setCreate(true)} full />
      </Card>
      <Txt variant="h2" accessibilityRole="header">{t("gr.myRooms")}</Txt>
      {list(mine, "users", t("gr.noRooms"))}
      <Txt variant="h2" accessibilityRole="header">{t("gr.publicRooms")}</Txt>
      <Row gap={0.75} style={{ flexWrap: "wrap" }}>
        <Chip label={t("gr.allGames")} active={game === ""} onPress={() => setGame("")} />
        {(games.data?.items ?? []).filter((g) => g.features?.rooms).map((g) => <Chip key={g.slug} label={L(g.name)} active={game === g.slug} onPress={() => setGame(g.slug)} />)}
      </Row>
      {list(pub, "globe", t("gr.noPublicRooms"))}
      {create && <CreateRoomSheet onClose={() => setCreate(false)} />}
    </ScrollView>
  );
}

type GameStat = { game: string; name: Loc; matches: number; wins: number; losses: number; draws: number; points: number; rating: number; streak: number; bestStreak: number; aiMatches: number; aiWins: number };
type StatsResp = { total: { matches: number; wins: number; losses: number; draws: number; points: number }; games: GameStat[] };
function Stats() {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const s = useAsync(() => api<StatsResp>("/me/game-stats"), []);
  useRefocus(s.reload);
  if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />;
  if (!s.data) return <Loading />;
  const d = s.data;
  if (d.games.length === 0) return <Empty icon="chart" title={t("gr.noStats")} />;
  const totals = [["matches", d.total.matches], ["winsLbl", d.total.wins], ["lossesLbl", d.total.losses], ["drawsLbl", d.total.draws], ["points", d.total.points]] as const;
  return (
    <ScrollView contentContainerStyle={{ padding: S(2), gap: S(1.5) }}
      refreshControl={<RefreshControl refreshing={s.loading && !!s.data} onRefresh={s.reload} tintColor={C.violet} />}>
      <Row gap={1} style={{ flexWrap: "wrap" }}>
        {totals.map(([k, n]) => (
          <Card key={k} style={{ flexGrow: 1, flexBasis: "30%", alignItems: "center", gap: S(0.5) }}>
            <Txt variant="faint">{t(`gr.${k}`)}</Txt>
            <Txt variant="h2">{fmtNum(n ?? 0, locale)}</Txt>
          </Card>
        ))}
      </Row>
      {d.games.map((g) => {
        const decided = g.matches - g.aiMatches;
        const rate = decided > 0 ? Math.round(((g.wins - g.aiWins) / decided) * 100) : null;
        const rows: [string, string | number][] = [
          [t("gr.matches"), g.matches], [t("gr.winsLbl"), g.wins], [t("gr.lossesLbl"), g.losses], [t("gr.drawsLbl"), g.draws],
          [t("gr.points"), fmtNum(g.points, locale)], [t("gr.streak"), g.streak], [t("gr.bestStreak"), g.bestStreak], [t("gr.aiMatches"), g.aiMatches],
          ...(rate !== null ? [[t("gr.winRate"), `${rate}%`] as [string, string]] : []),
        ];
        return (
          <Card key={g.game} style={{ gap: S(1) }}>
            <Row style={{ justifyContent: "space-between" }}>
              <Txt variant="bold">{L(g.name)}</Txt>
              <Pill tone="gold" text={`${t("gr.rating")} ${g.rating}`} />
            </Row>
            <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: S(0.5) }}>
              {rows.map(([k, v]) => (
                <Row key={k} style={{ width: "50%", justifyContent: "space-between", paddingEnd: S(1.5) }}>
                  <Txt variant="muted">{k}</Txt>
                  <Txt variant="bold">{v}</Txt>
                </Row>
              ))}
            </View>
          </Card>
        );
      })}
      <Txt variant="faint">{t("gr.rankedNote")}</Txt>
    </ScrollView>
  );
}

type MatchRow = { id: string; game: string; status: string; mode: GameMode; kind: string; roomId: string | null; myResult: string | null; createdAt: string };
function Matches() {
  const { t } = useI18n();
  const s = useAsync(() => api<{ items: MatchRow[] }>("/game-sessions"), []);
  useRefocus(s.reload);
  if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />;
  if (!s.data) return <Loading />;
  return (
    <FlatList data={s.data.items} keyExtractor={(m) => m.id} contentContainerStyle={{ padding: S(2), gap: S(1) }}
      refreshControl={<RefreshControl refreshing={s.loading && !!s.data} onRefresh={s.reload} tintColor={C.violet} />}
      ListEmptyComponent={<Empty icon="game" title={t("games.noMatches")} />}
      renderItem={({ item: m }) => {
        const res = m.myResult === "win" ? t("games.won") : m.myResult === "loss" ? t("games.lost") : m.myResult ? t("games.draw") : null;
        const sub = `${t(`gr.modes.${m.mode ?? "1v1"}`)}${m.kind === "ai" ? ` · ${t("gr.vsAi")}` : ""}`;
        return (
          <Pressable onPress={() => router.push(`/games/${m.id}`)} accessibilityRole="button" accessibilityLabel={`${t(`games.names.${m.game}`)} · ${sub}${res ? ` · ${res}` : ""}`}>
            <Card>
              <Row gap={1}>
                <View style={{ flex: 1 }}>
                  <Txt variant="bold">{t(`games.names.${m.game}`)}</Txt>
                  <Txt variant="faint">{sub}</Txt>
                </View>
                {res && <Pill tone={m.myResult === "win" ? "success" : m.myResult === "loss" ? "danger" : "default"} text={res} />}
                <Pill tone={m.status === "playing" ? "purple" : "default"} text={t(`games.status.${m.status}`)} />
              </Row>
            </Card>
          </Pressable>
        );
      }} />
  );
}
