import { useEffect, useRef, useState } from "react";
import { Animated, Pressable, View, type LayoutChangeEvent } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useI18n } from "../../lib/i18n";
import { useMotion } from "../../lib/motion";
import { C, R, S } from "../../lib/theme";
import { gameSoundMuted, playGameSound, setGameSoundMuted } from "../../lib/tones";
import { Icon } from "../Icon";
import { Button, Row, Txt } from "../ui";

type Tile = [number, number];
export type DominoView = {
  line: Tile[]; hand: Tile[]; handCounts: number[]; boneyardCount: number; turn: number;
  winnerSeat: number | null; draw: boolean; reason: string | null; canPlay: boolean;
  pips: number[] | null; revealed: Tile[][] | null;
};

const GOLD = "#D9AC45";
const PIPS: Record<number, number[]> = { 0: [], 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

/** نصف القطعة (u×u): في القطعة الأفقية يدور نمط النقاط معها كما في القطع الحقيقية */
function Half({ n, u, flat, dbl }: { n: number; u: number; flat: boolean; dbl: boolean }) {
  const d = Math.max(3, Math.round(u * 0.17)), pad = Math.round(u * 0.14);
  return (
    <View style={{ width: u, height: u, padding: pad, justifyContent: "space-between", direction: "ltr" }}>
      {[0, 1, 2].map((r) => (
        <View key={r} style={{ flexDirection: "row", justifyContent: "space-between" }}>
          {[0, 1, 2].map((c) => {
            const on = PIPS[n].includes(flat ? c * 3 + r : r * 3 + c);
            return <View key={c} style={{ width: d, height: d, borderRadius: d, backgroundColor: on ? (dbl ? "#4B1FA6" : "#17121F") : "transparent", borderBottomWidth: on ? 0.5 : 0, borderColor: "rgba(255,255,255,0.7)" }} />;
          })}
        </View>
      ))}
    </View>
  );
}

export function DominoTile({ t, vertical, onPress, disabled, dim, playable, fresh, u = 30 }: { t: Tile; vertical?: boolean; onPress?: () => void; disabled?: boolean; dim?: boolean; playable?: boolean; fresh?: boolean; u?: number }) {
  const dbl = t[0] === t[1];
  const { reduced } = useMotion();
  const pop = useRef(new Animated.Value(fresh && !reduced ? 0 : 1)).current;
  useEffect(() => { if (fresh && !reduced) { pop.setValue(0); Animated.spring(pop, { toValue: 1, useNativeDriver: true, friction: 5, tension: 120 }).start(); } }, [fresh, reduced, pop]);
  const pin = Math.max(4, Math.round(u * 0.2));
  const body = (
    <Animated.View style={{ opacity: dim ? 0.42 : pop.interpolate({ inputRange: [0, 1], outputRange: [0, 1] }), transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [1.35, 1] }) }, { translateY: pop.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) }] }}>
      <LinearGradient colors={["#FFFEF8", "#F6EEDB", "#E6D8B8"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
        style={{ flexDirection: vertical ? "column" : "row", alignItems: "center", borderRadius: Math.round(u * 0.22), borderWidth: playable || fresh ? 2 : 1, borderColor: playable || fresh ? GOLD : "rgba(150,120,60,0.45)", borderBottomWidth: playable || fresh ? 2 : 3, borderBottomColor: playable || fresh ? GOLD : "#B9A57A", shadowColor: playable ? GOLD : "#000", shadowOpacity: playable ? 0.7 : 0.45, shadowRadius: playable ? 8 : 4, shadowOffset: { width: 0, height: 3 }, elevation: playable ? 8 : 4 }}>
        <Half n={t[0]} u={u} flat={!vertical} dbl={dbl} />
        <View style={vertical ? { height: 2, alignSelf: "stretch", marginHorizontal: u * 0.14, backgroundColor: "#C9A04A", alignItems: "center", justifyContent: "center" } : { width: 2, alignSelf: "stretch", marginVertical: u * 0.14, backgroundColor: "#C9A04A", alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: pin, height: pin, borderRadius: pin, backgroundColor: "#D9AC45", borderWidth: 1, borderColor: "#8A651E" }} />
        </View>
        <Half n={t[1]} u={u} flat={!vertical} dbl={dbl} />
      </LinearGradient>
    </Animated.View>
  );
  if (!onPress) return <View accessibilityLabel={`${t[0]}-${t[1]}`}>{body}</View>;
  return <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={`${t[0]}-${t[1]}`} style={({ pressed }) => ({ transform: [{ translateY: pressed || playable ? -4 : 0 }] })}>{body}</Pressable>;
}

/** ظهر القطعة (لأيدي الخصوم والمخزون) */
const Back = ({ h = 22 }: { h?: number }) => (
  <LinearGradient colors={["#6A2BD0", "#2B0F5E"]} style={{ width: Math.round(h * 0.55), height: h, borderRadius: 3, borderWidth: 1, borderColor: "#C9A04A", alignItems: "center", justifyContent: "center" }}>
    <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: "#E3BE62" }} />
  </LinearGradient>
);

type Placed = { t: Tile; i: number; dbl: boolean };
/** ثعبان: صفوف تملأ عرض الطاولة، والصف التالي بالاتجاه المعاكس (قطعه مقلوبة لتتلاصق الأرقام) */
function snake(line: Tile[], width: number, u: number) {
  const gap = 3, wN = 2 * u + 2 + 2, wD = u + 2;
  const rows: Placed[][] = [[]]; let used = 0;
  line.forEach((t, i) => {
    const dbl = t[0] === t[1], w = (dbl ? wD : wN) + gap;
    if (used + w > width && rows[rows.length - 1].length) { rows.push([]); used = 0; }
    rows[rows.length - 1].push({ t, i, dbl }); used += w;
  });
  return rows;
}

/**
 * طاولة الدومينو (لاعبان أو أربعة في فريقين: المقعدان 0 و2 ضد 1 و3): الخادم يرسل يدك فقط،
 * وعدد قطع الآخرين والمخزون، ويكشف كل الأيدي بعد النهاية.
 */
export function DominoTable({ state, seat, canMove, onMove, spectator = false, names, teams = false }: { state: DominoView; seat: number; canMove: boolean; onMove: (m: { action: "play" | "draw" | "pass"; tile?: Tile; side?: "left" | "right" }) => void; spectator?: boolean; names?: string[]; teams?: boolean }) {
  const { t } = useI18n();
  const [choose, setChoose] = useState<Tile | null>(null);
  const [muted, setMuted] = useState(gameSoundMuted());
  const [width, setWidth] = useState(300);
  const onLayout = (e: LayoutChangeEvent) => setWidth(Math.floor(e.nativeEvent.layout.width));

  // الأصوات وإبراز آخر قطعة: مقارنة بالحالة السابقة (نقلات كل اللاعبين)
  const prev = useRef({ len: state.line.length, first: state.line[0], bone: state.boneyardCount, win: state.winnerSeat });
  const [fresh, setFresh] = useState<number | null>(null);
  useEffect(() => {
    const p = prev.current, len = state.line.length;
    if (len > p.len) {
      setFresh(p.first && (state.line[0][0] !== p.first[0] || state.line[0][1] !== p.first[1]) ? 0 : len - 1);
      playGameSound("tile");
    } else if (state.boneyardCount < p.bone) playGameSound("draw");
    const won = state.winnerSeat !== null && p.win === null && !spectator && (teams ? state.winnerSeat % 2 === seat % 2 : state.winnerSeat === seat);
    if (won) playGameSound("home");
    prev.current = { len, first: state.line[0], bone: state.boneyardCount, win: state.winnerSeat };
  }, [state.line, state.boneyardCount, state.winnerSeat, seat, spectator, teams]);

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

  const u = Math.max(16, Math.min(30, Math.floor(width / 15)));
  const handU = Math.max(24, Math.min(36, Math.floor(width / 11)));
  const rows = snake(state.line, width, u);
  const over = state.winnerSeat !== null || state.draw;
  const toggleMute = () => { const m = !muted; setMuted(m); setGameSoundMuted(m); if (!m) playGameSound("tile"); };

  return (
    <View style={{ gap: S(1.5) }} testID="domino-table">
      <Row gap={1} style={{ flexWrap: "wrap", justifyContent: "center" }}>
        {others.map((k) => {
          const turn = !over && state.turn === k;
          return (
            <View key={k} style={{ alignItems: "center", gap: 6, paddingVertical: S(1), paddingHorizontal: S(1.5), borderRadius: R.md, backgroundColor: C.surface, borderWidth: 1, borderColor: turn ? GOLD : C.border, minWidth: 110, shadowColor: GOLD, shadowOpacity: turn ? 0.5 : 0, shadowRadius: 10, elevation: turn ? 6 : 0 }}>
              <Txt variant="small" numberOfLines={1} style={{ fontWeight: "700", maxWidth: 150 }}>{teams && k % 2 === seat % 2 ? "🤝 " : ""}{names?.[k] || `${k + 1}`}</Txt>
              {state.revealed
                ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 3, justifyContent: "center", direction: "ltr" }}>{state.revealed[k].map((x, i) => <DominoTile key={i} t={x} vertical dim u={12} />)}</View>
                : <Row gap={0.25} style={{ direction: "ltr" }}>{Array.from({ length: Math.min(state.handCounts[k], 10) }, (_, i) => <Back key={i} />)}<Txt style={{ color: GOLD, fontWeight: "800", marginStart: 6 }}>{state.handCounts[k]}</Txt></Row>}
            </View>
          );
        })}
      </Row>

      <LinearGradient colors={["#F2D37E", "#B98A2E", "#F6DE96", "#8C6420", "#D9AC45"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ padding: 8, borderRadius: 20 }}>
        <LinearGradient colors={["#1E7A55", "#125A3E", "#0A3A28"]} start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 1 }} style={{ borderRadius: 13, padding: 8, minHeight: 220, gap: 8 }}>
          <Row style={{ justifyContent: "space-between", direction: "ltr" }}>
            <Row gap={0.25} style={{ backgroundColor: "rgba(0,0,0,0.28)", borderRadius: 999, paddingHorizontal: 8, paddingVertical: 4 }} testID="domino-boneyard">
              <Back h={18} /><Back h={18} /><Txt style={{ color: GOLD, fontWeight: "800", marginStart: 6 }}>{state.boneyardCount}</Txt>
            </Row>
            <Pressable onPress={toggleMute} accessibilityRole="button" accessibilityLabel={muted ? t("games.sound.on") : t("games.sound.off")} testID="domino-mute"
              style={{ width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.28)", borderWidth: 1, borderColor: "rgba(217,172,69,0.45)" }}>
              <Icon name={muted ? "volume-off" : "volume"} size={17} color="#F3E3B5" />
            </Pressable>
          </Row>
          <View onLayout={onLayout} style={{ flex: 1, justifyContent: "center", direction: "ltr" }} testID="domino-line">
            {state.line.length === 0
              ? <Txt style={{ color: "rgba(255,255,255,0.6)", textAlign: "center" }}>{canMove ? t("games.domino.startHint") : "—"}</Txt>
              : <View style={{ alignSelf: "center", gap: 6 }}>
                {rows.map((row, r) => (
                  <View key={r} style={{ flexDirection: r % 2 ? "row-reverse" : "row", alignItems: "center", gap: 3 }}>
                    {row.map(({ t: x, i, dbl }) => <DominoTile key={i} t={r % 2 && !dbl ? [x[1], x[0]] : x} vertical={dbl} fresh={fresh === i} u={u} />)}
                  </View>
                ))}
              </View>}
          </View>
          {choose && ends && (
            <Row gap={1} style={{ justifyContent: "center", flexWrap: "wrap" }}>
              <Button small title={t("games.domino.placeOn", { n: ends[0] })} onPress={() => { onMove({ action: "play", tile: choose, side: "left" }); setChoose(null); }} />
              <Button small title={t("games.domino.placeOn", { n: ends[1] })} onPress={() => { onMove({ action: "play", tile: choose, side: "right" }); setChoose(null); }} />
              <Button small kind="ghost" title={t("common.cancel")} onPress={() => setChoose(null)} />
            </Row>
          )}
        </LinearGradient>
      </LinearGradient>

      {spectator ? null : (
        <LinearGradient colors={["#2A1B12", "#1A100A"]} style={{ borderRadius: 18, padding: S(1.5), gap: S(1.25), borderWidth: 1, borderColor: !over && canMove ? GOLD : "#5A3E22" }}>
          <Row style={{ justifyContent: "space-between" }}>
            <Txt variant="bold" style={{ color: "#F3E3B5" }}>{t("games.domino.yourHand")}</Txt>
            {!over && canMove ? <View style={{ backgroundColor: GOLD, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2 }}><Txt variant="small" style={{ color: "#1A100A", fontWeight: "800" }}>{t("games.yourTurn")}</Txt></View> : null}
          </Row>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center", direction: "ltr", paddingTop: 4 }} testID="domino-hand">
            {state.hand.map((x, i) => <DominoTile key={`${x[0]}${x[1]}${i}`} t={x} vertical u={handU} onPress={() => play(x)} disabled={!canMove || !fits(x)} dim={canMove && !fits(x)} playable={canMove && fits(x)} />)}
          </View>
          {canMove && !state.canPlay && (
            <View style={{ alignItems: "center", gap: S(1) }}>
              <Txt variant="muted">{t("games.domino.noMove")}</Txt>
              {state.boneyardCount > 0
                ? <Button small title={t("games.domino.draw")} onPress={() => onMove({ action: "draw" })} testID="domino-draw" />
                : <Button small title={t("games.domino.pass")} onPress={() => onMove({ action: "pass" })} testID="domino-pass" />}
            </View>
          )}
        </LinearGradient>
      )}
      {pipsLine && <Txt variant="muted" style={{ textAlign: "center" }}>{pipsLine}</Txt>}
    </View>
  );
}
