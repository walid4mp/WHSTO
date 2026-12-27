import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../../lib/i18n";

export type ChessView = {
  board: Array<string | null>; turn: number; winnerSeat: number | null; draw: boolean; check: boolean;
  reason: string | null; lastMove: { from: number; to: number } | null;
  /** ساعة الشطرنج: المتبقي لكل لون (مللي ثانية)، وبداية الدور الحالي، ووقت الخادم لحظة الإرسال */
  clock?: { base: number; inc: number } | null; left?: [number, number] | null; clockStart?: number | null; clockNow?: number;
  legal: Array<{ from: string; to: string; promo: string | null }>;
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
const name = (i: number) => String.fromCharCode(97 + (i & 7)) + (8 - (i >> 3));

/** رقعة شطرنج: الخادم يرسل الحركات القانونية لصاحب الدور، والخادم وحده يقبل الحركة أو يرفضها */
export function ChessBoard({ state, seat, canMove, onMove }: { state: ChessView; seat: number; canMove: boolean; onMove: (m: { from: string; to: string; promotion?: string }) => void }) {
  const { t } = useI18n();
  const [sel, setSel] = useState<string | null>(null);
  const [promo, setPromo] = useState<{ from: string; to: string } | null>(null);
  const order = Array.from({ length: 64 }, (_, i) => (seat === 1 ? 63 - i : i));
  const targets = new Set(state.legal.filter((m) => m.from === sel).map((m) => m.to));
  const mine = (p: string | null) => !!p && (p === p.toUpperCase() ? 0 : 1) === seat;
  const kingInCheck = state.check ? state.board.indexOf(state.turn === 0 ? "K" : "k") : -1;
  const click = (i: number) => {
    if (!canMove) return;
    const sq = name(i);
    if (sel && targets.has(sq)) {
      const opts = state.legal.filter((m) => m.from === sel && m.to === sq);
      if (opts.some((m) => m.promo)) setPromo({ from: sel, to: sq });
      else onMove({ from: sel, to: sq });
      setSel(null);
      return;
    }
    setSel(mine(state.board[i]) && sel !== sq ? sq : null);
  };
  const clock = useChessClock(state);
  const over = state.winnerSeat !== null || state.draw;
  const Clock = ({ s }: { s: number }) => clock && (
    <div className={`chess-clock ${!over && state.turn === s ? "on" : ""} ${clock[s] < 20_000 ? "low" : ""}`} data-testid={`chess-clock-${s}`} dir="ltr"
      aria-label={`${t(s === 0 ? "games.chess.white" : "games.chess.black")} ${fmtClock(clock[s])}`}>
      <span className="who">{t(s === 0 ? "games.chess.white" : "games.chess.black")}</span><b>{fmtClock(clock[s])}</b>
    </div>
  );
  return (
    <div className="stack-1" style={{ alignItems: "center" }}>
      <Clock s={1 - seat} />
      <div className="chess" dir="ltr" role="grid" aria-label={t("games.names.chess")}>
        {order.map((i) => {
          const p = state.board[i], sq = name(i), dark = ((i >> 3) + (i & 7)) % 2 === 1;
          const cls = ["sq", dark ? "dk" : "lt", sel === sq && "sel", targets.has(sq) && (p ? "cap" : "dot"),
            state.lastMove && (state.lastMove.from === i || state.lastMove.to === i) && "last", kingInCheck === i && "chk"].filter(Boolean).join(" ");
          return (
            <button key={i} className={cls} onClick={() => click(i)} aria-label={`${sq}${p ? ` ${p}` : ""}`} disabled={!canMove}>
              {p && <span className={`pc ${p === p.toUpperCase() ? "w" : "b"}`}>{GLYPH[p.toLowerCase()]}{"︎"}</span>}
            </button>
          );
        })}
      </div>
      <Clock s={seat} />
      {promo && (
        <div className="card row" role="dialog" aria-label={t("games.chess.promote")}>
          <span className="small">{t("games.chess.promote")}</span>
          {(["q", "r", "b", "n"] as const).map((k) => (
            <button key={k} className="btn btn-sm" onClick={() => { onMove({ ...promo, promotion: k }); setPromo(null); }}>
              <span className={`pc ${seat === 0 ? "w" : "b"}`} style={{ fontSize: 26 }}>{GLYPH[k]}{"︎"}</span>
            </button>
          ))}
          <button className="btn btn-ghost btn-sm" onClick={() => setPromo(null)}>{t("common.cancel")}</button>
        </div>
      )}
    </div>
  );
}
