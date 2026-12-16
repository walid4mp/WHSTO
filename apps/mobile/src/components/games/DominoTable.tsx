import { useState } from "react";
import { Pressable, View } from "react-native";
import { useI18n } from "../../lib/i18n";
import { C, R, S } from "../../lib/theme";
import { Button, Row, Txt } from "../ui";

type Tile = [number, number];
export type DominoView = {
  line: Tile[]; hand: Tile[]; handCounts: number[]; boneyardCount: number; turn: number;
  winnerSeat: number | null; draw: boolean; reason: string | null; canPlay: boolean;
  pips: number[] | null; revealed: Tile[][] | null;
};

const PIPS: Record<number, number[]> = { 0: [], 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

function Half({ n, dot }: { n: number; dot: number }) {
  return (
    <View style={{ padding: 1, gap: 1, direction: "ltr" }}>
      {[0, 1, 2].map((r) => (
        <View key={r} style={{ flexDirection: "row", gap: 1 }}>
          {[0, 1, 2].map((c) => <View key={c} style={{ width: dot, height: dot, borderRadius: dot, backgroundColor: PIPS[n].includes(r * 3 + c) ? "#1C1726" : "transparent" }} />)}
        </View>
      ))}
    </View>
  );
}

export function DominoTile({ t, vertical, onPress, disabled, dim, dot = 6 }: { t: Tile; vertical?: boolean; onPress?: () => void; disabled?: boolean; dim?: boolean; dot?: number }) {
  const body = (
    <View style={{ flexDirection: vertical ? "column" : "row", alignItems: "center", backgroundColor: "#FBF8F1", borderRadius: 6, borderWidth: 1, borderColor: "#CFC7B6", padding: 2, opacity: dim ? 0.45 : 1 }}>
      <Half n={t[0]} dot={dot} />
      <View style={vertical ? { height: 1, alignSelf: "stretch", backgroundColor: "#B9B09C", marginVertical: 2 } : { width: 1, alignSelf: "stretch", backgroundColor: "#B9B09C", marginHorizontal: 2 }} />
      <Half n={t[1]} dot={dot} />
    </View>
  );
  if (!onPress) return <View accessibilityLabel={`${t[0]}-${t[1]}`}>{body}</View>;
  return <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={`${t[0]}-${t[1]}`} style={({ pressed }) => ({ transform: [{ translateY: pressed ? -3 : 0 }] })}>{body}</Pressable>;
}

/**
 * طاولة الدومينو (لاعبان أو أربعة في فريقين: المقعدان 0 و2 ضد 1 و3): الخادم يرسل يدك فقط،
 * وعدد قطع الآخرين والمخزون، ويكشف كل الأيدي بعد النهاية.
 */
export function DominoTable({ state, seat, canMove, onMove, spectator = false, names, teams = false }: { state: DominoView; seat: number; canMove: boolean; onMove: (m: { action: "play" | "draw" | "pass"; tile?: Tile; side?: "left" | "right" }) => void; spectator?: boolean; names?: string[]; teams?: boolean }) {
  const { t } = useI18n();
  const [choose, setChoose] = useState<Tile | null>(null);
  const ends = state.line.length ? [state.line[0][0], state.line[state.line.length - 1][1]] : null;
  const fitsL = (x: Tile) => !!ends && (x[0] === ends[0] || x[1] === ends[0]);
  const fitsR = (x: Tile) => !!ends && (x[0] === ends[1] || x[1] === ends[1]);
  const fits = (x: Tile) => !ends || fitsL(x) || fitsR(x);
  const play = (x: Tile) => {
    if (ends && fitsL(x) && fitsR(x) && ends[0] !== ends[1]) { setChoose(x); return; }
    onMove({ action: "play", tile: x, side: !ends ? undefined : fitsR(x) ? "right" : "left" });
  };
  const n = state.handCounts.length;
  const others = Array.from({ length: n }, (_, i) => i).filter((i) => spectator || i !== seat);
  // النقاط: لكل لاعب في الثنائي، ولكل فريق في الرباعي (فريقك أولاً)
  const pipsLine = state.pips ? (teams && n === 4
    ? t("games.domino.pips", { a: state.pips[seat % 2] + state.pips[(seat % 2) + 2], b: state.pips[1 - (seat % 2)] + state.pips[3 - (seat % 2)] })
    : n === 2 ? t("games.domino.pips", { a: state.pips[seat], b: state.pips[1 - seat] })
    : state.pips.map((x, i) => `${names?.[i] ?? i + 1}: ${x}`).join(" · ")) : null;
  return (
    <View style={{ gap: S(2) }}>
      <Txt variant="muted">{t("games.domino.boneyard", { n: state.boneyardCount })}</Txt>
      <View style={{ minHeight: 76, borderRadius: R.lg, padding: S(1.5), backgroundColor: "rgba(52,195,143,0.14)", borderWidth: 1, borderColor: C.border, flexDirection: "row", flexWrap: "wrap", gap: 3, alignItems: "center", justifyContent: "center", direction: "ltr" }}>
        {state.line.length === 0 ? <Txt variant="faint">—</Txt> : state.line.map((x, i) => <DominoTile key={i} t={x} vertical={x[0] === x[1]} dot={4} />)}
      </View>
      {choose && ends && (
        <Row gap={1} style={{ justifyContent: "center" }}>
          <Button small kind="secondary" title={t("games.domino.placeOn", { n: ends[0] })} onPress={() => { onMove({ action: "play", tile: choose, side: "left" }); setChoose(null); }} />
          <Button small kind="secondary" title={t("games.domino.placeOn", { n: ends[1] })} onPress={() => { onMove({ action: "play", tile: choose, side: "right" }); setChoose(null); }} />
          <Button small kind="ghost" title={t("common.cancel")} onPress={() => setChoose(null)} />
        </Row>
      )}
      {state.revealed && others.map((k) => (
        <View key={k} style={{ gap: 4 }}>
          {names?.[k] ? <Txt variant="faint" style={{ textAlign: "center" }}>{names[k]}</Txt> : null}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "center", direction: "ltr" }}>{state.revealed![k].map((x, i) => <DominoTile key={i} t={x} vertical dim dot={4} />)}</View>
        </View>
      ))}
      {spectator ? null : <>
        <Txt variant="bold">{t("games.domino.yourHand")}</Txt>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center", direction: "ltr" }}>
          {state.hand.map((x, i) => <DominoTile key={`${x[0]}${x[1]}${i}`} t={x} vertical onPress={() => play(x)} disabled={!canMove || !fits(x)} dim={canMove && !fits(x)} />)}
        </View>
      </>}
      {canMove && !state.canPlay && (
        <View style={{ alignItems: "center", gap: S(1) }}>
          <Txt variant="muted">{t("games.domino.noMove")}</Txt>
          {state.boneyardCount > 0
            ? <Button small title={t("games.domino.draw")} onPress={() => onMove({ action: "draw" })} />
            : <Button small title={t("games.domino.pass")} onPress={() => onMove({ action: "pass" })} />}
        </View>
      )}
      {pipsLine && <Txt variant="muted" style={{ textAlign: "center" }}>{pipsLine}</Txt>}
    </View>
  );
}
