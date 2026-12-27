import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View, useWindowDimensions } from "react-native";
import { useI18n } from "../../lib/i18n";
import { C, R, S } from "../../lib/theme";
import { Button, Row, Txt } from "../ui";

export type ChessView = {
  board: (string | null)[]; turn: number; winnerSeat: number | null; draw: boolean; check: boolean;
  reason: string | null; lastMove: { from: number; to: number } | null;
  /** ساعة الشطرنج: المتبقي لكل لون (مللي ثانية)، وبداية الدور الحالي، ووقت الخادم لحظة الإرسال */
  clock?: { base: number; inc: number } | null; left?: [number, number] | null; clockStart?: number | null; clockNow?: number;
  legal: { from: string; to: string; promo: string | null }[];
};

/** الوقت المتبقي لكل لون الآن، محسوباً من ساعة الخادم (فرق ساعة الجهاز يُصحَّح بـ clockNow) */
export function useChessClock(state: ChessView): [number, number] | null {
  const [now, setNow] = useState(() => Date.now());
  const skew = useMemo(() => (state.clockNow ? Date.now() - state.clockNow : 0), [state.clockNow]);
  const running = !!state.left && state.clockStart != null && state.winnerSeat === null && !state.draw;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [running]);
  if (!state.left) return null;
  const used = running ? Math.max(0, now - skew - state.clockStart!) : 0;
  return state.turn === 0 ? [Math.max(0, state.left[0] - used), state.left[1]] : [state.left[0], Math.max(0, state.left[1] - used)];
}
export const fmtClock = (ms: number) => {
  const s = ms < 10_000 ? Math.ceil(ms / 100) / 10 : Math.ceil(ms / 1000);
  if (ms < 10_000) return s.toFixed(1);
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
};

const GLYPH: Record<string, string> = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
const sqName = (i: number) => String.fromCharCode(97 + (i & 7)) + (8 - (i >> 3));
const LIGHT = "#E6DDF7", DARK = "#6B4BC4";

/** رقعة الشطرنج: التلميح من الحركات القانونية التي يرسلها الخادم، والخادم وحده يقبل الحركة */
export function ChessBoard({ state, seat, canMove, onMove, maxWidth }: { state: ChessView; seat: number; canMove: boolean; onMove: (m: { from: string; to: string; promotion?: string }) => void; maxWidth?: number }) {
  const { t } = useI18n();
  const { width } = useWindowDimensions();
  // maxWidth: عرض الحاوية الفعلي (داخل بطاقة الغرفة) بدل عرض الشاشة كله
  const size = Math.min(maxWidth ?? width - S(4), 480);
  const cell = size / 8;
  const [sel, setSel] = useState<string | null>(null);
  const [promo, setPromo] = useState<{ from: string; to: string } | null>(null);
  const targets = new Set(state.legal.filter((m) => m.from === sel).map((m) => m.to));
  const mine = (p: string | null) => !!p && (p === p.toUpperCase() ? 0 : 1) === seat;
  const kingInCheck = state.check ? state.board.indexOf(state.turn === 0 ? "K" : "k") : -1;
  const press = (i: number) => {
    if (!canMove) return;
    const sq = sqName(i);
    if (sel && targets.has(sq)) {
      if (state.legal.some((m) => m.from === sel && m.to === sq && m.promo)) setPromo({ from: sel, to: sq });
      else onMove({ from: sel, to: sq });
      setSel(null);
      return;
    }
    setSel(mine(state.board[i]) && sel !== sq ? sq : null);
  };
  const rows = Array.from({ length: 8 }, (_, r) => Array.from({ length: 8 }, (_, f) => (seat === 1 ? 63 - (r * 8 + f) : r * 8 + f)));
  const clock = useChessClock(state);
  const over = state.winnerSeat !== null || state.draw;
  const Clock = ({ s }: { s: number }) => {
    if (!clock) return null;
    const on = !over && state.turn === s, low = clock[s] < 20_000;
    return (
      <View testID={`chess-clock-${s}`} accessibilityLabel={`${t(s === 0 ? "games.chess.white" : "games.chess.black")} ${fmtClock(clock[s])}`}
        style={{ width: size, flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: S(1.5), paddingVertical: S(0.75), borderRadius: R.md,
          backgroundColor: on ? (low ? "rgba(240,80,110,0.22)" : "rgba(124,92,255,0.22)") : C.surface2, borderWidth: 1, borderColor: on ? (low ? C.danger : C.violet) : C.border }}>
        <Txt variant="small">{t(s === 0 ? "games.chess.white" : "games.chess.black")}</Txt>
        <Text style={{ fontSize: 22, fontVariant: ["tabular-nums"], fontWeight: "700", color: low && on ? C.danger : C.text }}>{fmtClock(clock[s])}</Text>
      </View>
    );
  };
  return (
    <View style={{ alignItems: "center", gap: S(1.5) }}>
      <Clock s={1 - seat} />
      <View style={{ width: size, height: size, borderRadius: R.md, overflow: "hidden", borderWidth: 1, borderColor: C.borderStrong, direction: "ltr" }}>
        {rows.map((row, r) => (
          <View key={r} style={{ flexDirection: "row" }}>
            {row.map((i) => {
              const p = state.board[i], sq = sqName(i), dark = ((i >> 3) + (i & 7)) % 2 === 1;
              const last = state.lastMove && (state.lastMove.from === i || state.lastMove.to === i);
              return (
                <Pressable key={i} onPress={() => press(i)} disabled={!canMove} accessibilityRole="button" accessibilityLabel={`${sq}${p ? ` ${p}` : ""}`}
                  style={{ width: cell, height: cell, alignItems: "center", justifyContent: "center", backgroundColor: dark ? DARK : LIGHT }}>
                  {last && <View style={{ position: "absolute", inset: 0, backgroundColor: "rgba(245,184,61,0.38)" }} />}
                  {kingInCheck === i && <View style={{ position: "absolute", inset: 0, backgroundColor: "rgba(240,80,110,0.6)" }} />}
                  {sel === sq && <View style={{ position: "absolute", inset: 0, borderWidth: 3, borderColor: "#F5B83D" }} />}
                  {p && <Text style={{ fontSize: cell * 0.72, lineHeight: cell * 0.9, color: p === p.toUpperCase() ? "#FFFDF7" : "#15121C", textShadowColor: p === p.toUpperCase() ? "#000" : "rgba(255,255,255,0.4)", textShadowRadius: 2 }}>{GLYPH[p.toLowerCase()]}{"︎"}</Text>}
                  {targets.has(sq) && (p
                    ? <View style={{ position: "absolute", inset: 3, borderRadius: cell, borderWidth: 3, borderColor: "rgba(0,0,0,0.32)" }} />
                    : <View style={{ position: "absolute", width: cell * 0.28, height: cell * 0.28, borderRadius: cell, backgroundColor: "rgba(0,0,0,0.3)" }} />)}
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
      <Clock s={seat} />
      {promo && (
        <View style={{ gap: S(1), alignItems: "center" }}>
          <Txt variant="muted">{t("games.chess.promote")}</Txt>
          <Row gap={1}>
            {(["q", "r", "b", "n"] as const).map((k) => (
              <Pressable key={k} accessibilityRole="button" accessibilityLabel={k} onPress={() => { onMove({ ...promo, promotion: k }); setPromo(null); }}
                style={{ width: 52, height: 52, borderRadius: R.sm, backgroundColor: C.surface2, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: C.border }}>
                <Text style={{ fontSize: 34, color: seat === 0 ? "#FFFDF7" : "#15121C", textShadowColor: "#000", textShadowRadius: seat === 0 ? 2 : 0 }}>{GLYPH[k]}{"︎"}</Text>
              </Pressable>
            ))}
          </Row>
          <Button small kind="ghost" title={t("common.cancel")} onPress={() => setPromo(null)} />
        </View>
      )}
    </View>
  );
}
