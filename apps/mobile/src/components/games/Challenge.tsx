/**
 * تحدي أصدقاء (نفس الويب): خصم واحد، أو شريك وخصمان (2 ضد 2)، أو عدة لاعبين (للجميع).
 * يُستعمل في لوحة صفحة الألعاب وفي شاشة التحدي المستقلة.
 */
import { useState } from "react";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import type { Card as UserCard, GameInfo, GameMode, TimeControl } from "../../lib/games";
import { Button, Loading, Notice } from "../ui";
import { Choice, PeoplePicker, PickedUser, TimeControlPicker } from "./RoomBits";
import { QuizPicker, quizBody, type QuizChoice } from "./Quiz";

export function ChallengeForm({ game, onCreated }: { game: GameInfo; onCreated: (sessionId: string) => void }) {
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
    if (busy) return;
    if (mode === "1v1") { void send([u]); return; }
    if (mode === "2v2" && !partner) { setPartner(u); return; }
    setOpps((x) => (x.length < need ? [...x, u] : x));
  };
  const chosen = [...(partner ? [partner] : []), ...opps].map((u) => u.id);
  const ready = mode === "2v2" ? !!partner && opps.length === 2 : opps.length >= 1;
  const searchOpen = mode === "1v1" || (mode === "2v2" ? !partner || opps.length < 2 : opps.length < need);
  return (
    <>
      {modes.length > 1 && <Choice label={t("gr.mode")} value={mode} options={modes.map((x) => [x, t(`gr.modes.${x}`)])} onChange={(x) => { setMode(x); setOpps([]); setPartner(null); }} />}
      {game.slug === "chess" && <TimeControlPicker value={tc} onChange={setTc} />}
      {game.slug === "quiz" && <QuizPicker value={quiz} onChange={setQuiz} />}
      {mode === "2v2" && partner && <PickedUser u={partner} label={t("gr.partner")} onRemove={() => setPartner(null)} />}
      {opps.map((u) => <PickedUser key={u.id} u={u} label={t("games.opponent")} onRemove={() => setOpps((x) => x.filter((y) => y.id !== u.id))} />)}
      {searchOpen && !(busy && mode === "1v1") && <PeoplePicker label={mode === "2v2" && !partner ? t("gr.partner") : t("games.opponent")} onPick={pick} exclude={[...chosen, user?.id ?? ""]} />}
      {busy && mode === "1v1" && <Loading />}
      {err && <Notice text={err} />}
      {mode !== "1v1" && <Button full title={t("games.challenge")} loading={busy} disabled={!ready || busy} onPress={() => send(opps)} />}
    </>
  );
}
