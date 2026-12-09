import { useState } from "react";
import { Pressable, Text, View, useWindowDimensions } from "react-native";
import { useI18n } from "../../lib/i18n";
import { C, R, S } from "../../lib/theme";
import { Button, Row, Txt } from "../ui";

export type ChessView = {
  board: (string | null)[]; turn: number; winnerSeat: number | null; draw: boolean; check: boolean;
  reason: string | null; lastMove: { from: number; to: number } | null;
  legal: { from: string; to: string; promo: string | null }[];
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
  return (
    <View style={{ alignItems: "center", gap: S(1.5) }}>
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
