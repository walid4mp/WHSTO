import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, View } from "react-native";
import Svg, { Circle, Defs, Ellipse, G, LinearGradient as SvgLinear, Path, Polygon, RadialGradient, Rect, Stop } from "react-native-svg";
import { LinearGradient } from "expo-linear-gradient";
import { useI18n } from "../../lib/i18n";
import { useMotion } from "../../lib/motion";
import { gameSoundMuted, playGameSound, setGameSoundMuted } from "../../lib/tones";
import { LANES, LUDO_COLORS, SAFE, TRACK, YARDS, spot, type RC } from "../../lib/ludo-geom";
import { Icon } from "../Icon";
import { Txt } from "../ui";

type LudoAction =
  | { seat: number; action: "roll"; dice: number; noMove: boolean; lostTurn: boolean }
  | { seat: number; action: "move"; dice: number; token: number; from: number; to: number; captured: { seat: number; token: number }[]; home: boolean };
export type LudoView = {
  n: number; teams: boolean; colors: number[]; tokens: number[][]; turn: number; phase: "roll" | "move"; dice: number | null;
  moves: number; winnerSeat: number | null; draw: boolean; out: number[]; finished: number[]; lastAction: LudoAction | null; legal: number[];
};

const GOLD = "#D9AC45";
const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const STAR = "M0,-0.34 L0.1,-0.11 L0.33,-0.1 L0.15,0.05 L0.21,0.28 L0,0.15 L-0.21,0.28 L-0.15,0.05 L-0.33,-0.1 L-0.1,-0.11 Z";

/** حجر النرد: يتقلب بين وجوه عشوائية أثناء الرمي ويدور (إلا عند تقليل الحركة) */
function Die({ value, rolling, color, onRoll, disabled, label }: { value: number | null; rolling: boolean; color: string; onRoll: () => void; disabled: boolean; label: string }) {
  const { reduced } = useMotion();
  const [face, setFace] = useState(value ?? 6);
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!rolling) { if (value) setFace(value); spin.stopAnimation(); spin.setValue(0); return; }
    const id = setInterval(() => setFace(1 + Math.floor(Math.random() * 6)), 70);
    if (!reduced) Animated.loop(Animated.timing(spin, { toValue: 1, duration: 450, easing: Easing.linear, useNativeDriver: true })).start();
    return () => clearInterval(id);
  }, [rolling, value, reduced, spin]);
  const size = 64, d = 11;
  return (
    <Pressable onPress={onRoll} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} testID="ludo-die">
      <Animated.View style={{ transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) }], opacity: disabled && !rolling ? 0.85 : 1 }}>
        <LinearGradient colors={["#FFFFFF", "#ECE4D2"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
          style={{ width: size, height: size, borderRadius: 16, borderWidth: 3, borderColor: color, padding: 10, justifyContent: "space-between", shadowColor: disabled ? "#000" : color, shadowOpacity: disabled ? 0.4 : 0.8, shadowRadius: disabled ? 6 : 12, elevation: 8 }}>
          {[0, 1, 2].map((r) => (
            <View key={r} style={{ flexDirection: "row", justifyContent: "space-between" }}>
              {[0, 1, 2].map((c) => <View key={c} style={{ width: d, height: d, borderRadius: d, backgroundColor: PIPS[face].includes(r * 3 + c) ? "#1B1626" : "transparent" }} />)}
            </View>
          ))}
        </LinearGradient>
      </Animated.View>
    </Pressable>
  );
}

/**
 * لوحة اللودو (نفس تصميم الموقع ومنطقه): النرد على الخادم، تحريك القطعة خانة خانة مع صوت كل خطوة،
 * واللوحة تدور حتى يكون لون اللاعب أسفل اليسار.
 */
export function LudoBoard({ state, seat, canMove, onMove, spectator = false, names, width }: { state: LudoView; seat: number; canMove: boolean; onMove: (m: { action: "roll" | "move"; token?: number }) => void; spectator?: boolean; names?: string[]; width: number }) {
  const { t } = useI18n();
  const [muted, setMuted] = useState(gameSoundMuted());
  const [rolling, setRolling] = useState(false);
  const [anim, setAnim] = useState<{ seat: number; token: number; p: number; la: Extract<LudoAction, { action: "move" }> } | null>(null);
  const [blink, setBlink] = useState(false);
  const seen = useRef(state.moves);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  useEffect(() => {
    if (state.moves === seen.current) return;
    seen.current = state.moves;
    const la = state.lastAction;
    if (!la) return;
    // حركة جديدة وصلت أثناء تحريك سابق: ننهي السابق فوراً (وإلا بقيت القطع مقفلة)
    timers.current.forEach(clearTimeout); timers.current = [];
    setAnim(null);
    if (la.action === "roll") {
      playGameSound("dice"); setRolling(true);
      timers.current.push(setTimeout(() => setRolling(false), 550));
      return;
    }
    setRolling(false);
    const path = la.from === -1 ? [0] : Array.from({ length: la.to - la.from }, (_, i) => la.from + 1 + i);
    setAnim({ seat: la.seat, token: la.token, p: la.from, la });
    path.forEach((p, i) => timers.current.push(setTimeout(() => { setAnim({ seat: la.seat, token: la.token, p, la }); playGameSound("step"); }, 140 * (i + 1))));
    timers.current.push(setTimeout(() => {
      setAnim(null);
      if (la.captured.length) playGameSound("capture"); else if (la.home) playGameSound("home");
    }, 140 * (path.length + 1)));
  }, [state.moves, state.lastAction]);

  const myColor = spectator ? 3 : state.colors[seat] ?? 0;
  const rotation = ((3 - myColor) % 4) * 90;
  const over = state.winnerSeat !== null || state.draw;
  const myTurn = !spectator && canMove && !over && state.turn === seat;
  const canRoll = myTurn && state.phase === "roll" && !rolling;
  const legal = myTurn && state.phase === "move" && !anim ? state.legal : [];
  const turnColor = LUDO_COLORS[state.colors[state.turn] ?? 0];
  const nameOf = (s: number) => names?.[s] || `${s + 1}`;

  // وميض حلقة القطع الممكنة
  useEffect(() => {
    if (!legal.length) return;
    const id = setInterval(() => setBlink((b) => !b), 500);
    return () => clearInterval(id);
  }, [legal.length]);
  // قطعة واحدة فقط ممكنة: تتحرك تلقائياً بعد لحظة (مرة واحدة لكل رمية)
  const autoFor = useRef(-1);
  useEffect(() => {
    if (legal.length !== 1 || autoFor.current === state.moves) return;
    autoFor.current = state.moves;
    const id = setTimeout(() => onMove({ action: "move", token: legal[0] }), 650);
    return () => { clearTimeout(id); autoFor.current = -1; };
  }, [legal.length, legal[0], state.moves]); // eslint-disable-line react-hooks/exhaustive-deps

  const pieces: Array<{ s: number; i: number; at: RC; ok: boolean }> = [];
  state.tokens.forEach((tk, s) => {
    if (state.out.includes(s)) return;
    tk.forEach((p, i) => {
      let at = spot(state.colors[s], p, i);
      if (anim && anim.seat === s && anim.token === i) at = spot(state.colors[s], anim.p, i);
      else if (anim && anim.la.captured.some((c) => c.seat === s && c.token === i)) at = spot(state.colors[anim.la.seat], anim.la.to, 0);
      pieces.push({ s, i, at, ok: s === seat && legal.includes(i) });
    });
  });
  const groups = new Map<string, number[]>();
  pieces.forEach((pc, k) => { const key = pc.at.join(","); groups.set(key, [...(groups.get(key) ?? []), k]); });

  let hint = "";
  const la = state.lastAction;
  if (!over) {
    if (la?.action === "roll" && la.noMove && !rolling) hint = la.lostTurn ? t("games.ludo.lostTurn", { name: nameOf(la.seat) }) : t("games.ludo.noMove", { name: nameOf(la.seat), n: la.dice });
    else if (myTurn) hint = state.phase === "roll" ? t("games.ludo.rollHint") : t("games.ludo.pick");
    else hint = t("games.turnOf", { name: nameOf(state.turn) });
  }
  const toggleMute = () => { const m = !muted; setMuted(m); setGameSoundMuted(m); if (!m) playGameSound("dice"); };
  const size = Math.max(240, Math.min(width - 20, 560));

  return (
    <View style={{ gap: 12 }} testID="ludo-board">
      <LinearGradient colors={["#F2D37E", "#B98A2E", "#F6DE96", "#8C6420", "#D9AC45"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ padding: 10, borderRadius: 22, alignSelf: "center" }}>
        <View style={{ borderRadius: 14, overflow: "hidden", backgroundColor: "#2A1B12" }}>
          <Svg width={size} height={size} viewBox="-0.15 -0.15 15.3 15.3">
            <Defs>
              {LUDO_COLORS.map((c, k) => (
                <RadialGradient key={k} id={`ltok${k}`} cx="35%" cy="30%" r="75%"><Stop offset="0" stopColor={c.light} /><Stop offset="0.55" stopColor={c.main} /><Stop offset="1" stopColor={c.dark} /></RadialGradient>
              ))}
              <SvgLinear id="lboard" x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor="#FFFDF7" /><Stop offset="1" stopColor="#EFE6D2" /></SvgLinear>
            </Defs>
            <G rotation={rotation} originX={7.5} originY={7.5}>
              <Rect x={0} y={0} width={15} height={15} rx={0.5} fill="url(#lboard)" />
              {YARDS.map(([r, c], k) => (
                <G key={k}>
                  <Rect x={c + 0.12} y={r + 0.12} width={5.76} height={5.76} rx={0.55} fill={LUDO_COLORS[k].main} />
                  <Rect x={c + 0.85} y={r + 0.85} width={4.3} height={4.3} rx={0.45} fill="#FFFDF7" stroke={LUDO_COLORS[k].dark} strokeWidth={0.06} />
                  {[[1.75, 1.75], [1.75, 4.25], [4.25, 1.75], [4.25, 4.25]].map(([dr, dc], i) => <Circle key={i} cx={c + dc} cy={r + dr} r={0.55} fill={LUDO_COLORS[k].light} stroke={LUDO_COLORS[k].main} strokeWidth={0.08} />)}
                </G>
              ))}
              {TRACK.map(([r, c], i) => {
                const start = i % 13 === 0 ? LUDO_COLORS[i / 13] : null;
                return (
                  <G key={i}>
                    <Rect x={c + 0.03} y={r + 0.03} width={0.94} height={0.94} rx={0.12} fill={start ? start.main : "#FFFFFF"} stroke="#D8CCB0" strokeWidth={0.04} />
                    {SAFE.includes(i) && <G x={c + 0.5} y={r + 0.5}><Path d={STAR} fill={start ? "#FFFFFF" : "#CBB88A"} /></G>}
                  </G>
                );
              })}
              {LANES.map((lane, k) => lane.map(([r, c], i) => <Rect key={`${k}-${i}`} x={c + 0.03} y={r + 0.03} width={0.94} height={0.94} rx={0.12} fill={LUDO_COLORS[k].main} stroke={LUDO_COLORS[k].dark} strokeWidth={0.04} />))}
              <Polygon points="6,6 6,9 7.5,7.5" fill={LUDO_COLORS[0].main} />
              <Polygon points="6,6 9,6 7.5,7.5" fill={LUDO_COLORS[1].main} />
              <Polygon points="9,6 9,9 7.5,7.5" fill={LUDO_COLORS[2].main} />
              <Polygon points="6,9 9,9 7.5,7.5" fill={LUDO_COLORS[3].main} />
              <Circle cx={7.5} cy={7.5} r={0.55} fill="#FFFDF7" stroke={GOLD} strokeWidth={0.1} />
              {pieces.map((pc, k) => {
                const g = groups.get(pc.at.join(","))!;
                const idx = g.indexOf(k), many = g.length > 1;
                const off = many ? [[-0.2, -0.2], [0.2, 0.2], [0.2, -0.2], [-0.2, 0.2]][idx % 4] : [0, 0];
                const sc = many ? 0.72 : 1;
                const col = state.colors[pc.s];
                return (
                  <G key={`${pc.s}-${pc.i}`} x={pc.at[1] + off[0]} y={pc.at[0] + off[1]} scale={sc} onPress={pc.ok ? () => onMove({ action: "move", token: pc.i }) : undefined}>
                    {pc.ok && <Circle r={0.62} fill="rgba(0,0,0,0.001)" stroke={GOLD} strokeWidth={blink ? 0.18 : 0.1} strokeOpacity={blink ? 0.4 : 1} />}
                    <Ellipse cx={0.04} cy={0.12} rx={0.36} ry={0.28} fill="rgba(0,0,0,0.28)" />
                    <Circle r={0.38} fill={`url(#ltok${col})`} stroke="#FFFFFF" strokeWidth={0.07} />
                    <Circle r={0.17} fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth={0.05} />
                    <Ellipse cx={-0.1} cy={-0.15} rx={0.12} ry={0.07} fill="rgba(255,255,255,0.7)" />
                  </G>
                );
              })}
            </G>
          </Svg>
        </View>
      </LinearGradient>
      <LinearGradient colors={["#2A1B12", "#1A100A"]} style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 18, borderWidth: 1, borderColor: "#5A3E22" }}>
        <Die value={state.dice} rolling={rolling} color={turnColor.main} disabled={!canRoll} onRoll={() => { setRolling(true); timers.current.push(setTimeout(() => setRolling(false), 2500)); onMove({ action: "roll" }); }} label={t("games.ludo.roll")} />
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <Txt variant="bold" style={{ color: "#F3E3B5" }} accessibilityRole="text" testID="ludo-hint">{hint}</Txt>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {state.colors.map((c, s) => (
              <View key={s} style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, borderWidth: 1, borderColor: state.turn === s && !over ? GOLD : "transparent", backgroundColor: state.turn === s && !over ? "rgba(217,172,69,0.15)" : "rgba(255,255,255,0.06)", opacity: state.out.includes(s) ? 0.4 : 1 }}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: LUDO_COLORS[c].main }} />
                <Txt variant="small" numberOfLines={1} style={{ color: "#F3E3B5", maxWidth: 120 }}>{nameOf(s)} · {state.tokens[s].filter((p) => p >= 56).length}/4</Txt>
              </View>
            ))}
          </View>
        </View>
        <Pressable onPress={toggleMute} accessibilityRole="button" accessibilityLabel={muted ? t("games.sound.on") : t("games.sound.off")} testID="ludo-mute"
          style={{ width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.28)", borderWidth: 1, borderColor: "rgba(217,172,69,0.45)" }}>
          <Icon name={muted ? "volume-off" : "volume"} size={17} color="#F3E3B5" />
        </Pressable>
      </LinearGradient>
    </View>
  );
}
