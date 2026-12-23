import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { gameSoundMuted, playGameSound, setGameSoundMuted } from "../../lib/tones";
import { LANES, LUDO_COLORS, SAFE, TRACK, YARDS, spot, type RC } from "../../lib/ludo-geom";
import { Icon } from "../Icon";

type LudoAction =
  | { seat: number; action: "roll"; dice: number; noMove: boolean; lostTurn: boolean }
  | { seat: number; action: "move"; dice: number; token: number; from: number; to: number; captured: { seat: number; token: number }[]; home: boolean };
export type LudoView = {
  n: number; teams: boolean; colors: number[]; tokens: number[][]; turn: number; phase: "roll" | "move"; dice: number | null;
  moves: number; winnerSeat: number | null; draw: boolean; out: number[]; finished: number[]; lastAction: LudoAction | null; legal: number[];
};

const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const STAR = "M0,-0.34 L0.1,-0.11 L0.33,-0.1 L0.15,0.05 L0.21,0.28 L0,0.15 L-0.21,0.28 L-0.15,0.05 L-0.33,-0.1 L-0.1,-0.11 Z";

/** حجر النرد: وجه بنقاط بارزة؛ أثناء الرمي يتقلب بين وجوه عشوائية */
function Die({ value, rolling, color, onRoll, disabled, label }: { value: number | null; rolling: boolean; color: string; onRoll: () => void; disabled: boolean; label: string }) {
  const [face, setFace] = useState(value ?? 6);
  useEffect(() => {
    if (!rolling) { if (value) setFace(value); return; }
    const id = setInterval(() => setFace(1 + Math.floor(Math.random() * 6)), 70);
    return () => clearInterval(id);
  }, [rolling, value]);
  return (
    <button className={`ldie ${rolling ? "rolling" : ""} ${!disabled ? "ready" : ""}`} style={{ "--lc": color } as React.CSSProperties} onClick={onRoll} disabled={disabled} aria-label={label} data-testid="ludo-die">
      <span className="ldie-face">{Array.from({ length: 9 }, (_, i) => <i key={i} className={PIPS[face].includes(i) ? "on" : ""} />)}</span>
    </button>
  );
}

/**
 * لوحة اللودو: النرد يُرمى على الخادم، والواجهة تعرض النتيجة وتحرّك القطعة خانة خانة مع صوت لكل خطوة.
 * اللوحة تدور حتى يكون لون اللاعب في الزاوية السفلى اليسرى.
 */
export function LudoBoard({ state, seat, canMove, onMove, spectator = false, names }: { state: LudoView; seat: number; canMove: boolean; onMove: (m: { action: "roll" | "move"; token?: number }) => void; spectator?: boolean; names?: string[] }) {
  const { t } = useI18n();
  const [muted, setMuted] = useState(gameSoundMuted);
  const [rolling, setRolling] = useState(false);
  const [anim, setAnim] = useState<{ seat: number; token: number; p: number; la: Extract<LudoAction, { action: "move" }> } | null>(null);
  const seen = useRef(state.moves);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  // كل حركة جديدة (لأي لاعب): صوت النرد وتقلّبه، أو تحريك القطعة خطوة خطوة ثم صوت الأكل/البيت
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
      timers.current.push(window.setTimeout(() => setRolling(false), 550));
      return;
    }
    setRolling(false);
    const path = la.from === -1 ? [0] : Array.from({ length: la.to - la.from }, (_, i) => la.from + 1 + i);
    setAnim({ seat: la.seat, token: la.token, p: la.from, la });
    path.forEach((p, i) => timers.current.push(window.setTimeout(() => { setAnim({ seat: la.seat, token: la.token, p, la }); playGameSound("step"); }, 140 * (i + 1))));
    timers.current.push(window.setTimeout(() => {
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
  // قطعة واحدة فقط ممكنة: تتحرك تلقائياً بعد لحظة (مرة واحدة لكل رمية)
  const autoFor = useRef(-1);
  useEffect(() => {
    if (legal.length !== 1 || autoFor.current === state.moves) return;
    autoFor.current = state.moves;
    const id = window.setTimeout(() => onMove({ action: "move", token: legal[0] }), 650);
    return () => { clearTimeout(id); autoFor.current = -1; };
  }, [legal.length, legal[0], state.moves]); // eslint-disable-line react-hooks/exhaustive-deps
  const turnColor = LUDO_COLORS[state.colors[state.turn] ?? 0];
  const nameOf = (s: number) => names?.[s] || `${s + 1}`;

  // مواضع القطع (القطعة المتحركة في خانتها الحالية، والمأكولة تبقى مكانها حتى تصل الآكلة)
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
  // أكثر من قطعة في خانة واحدة: نزيحها قليلاً ونصغّرها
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

  return (
    <div className="ludo" data-testid="ludo-board">
      <div className="lframe">
        <svg viewBox="-0.15 -0.15 15.3 15.3" className="lsvg" role="img" aria-label={t("games.names.ludo")}>
          <defs>
            {LUDO_COLORS.map((c, k) => (
              <radialGradient key={k} id={`ltok${k}`} cx="35%" cy="30%" r="75%"><stop offset="0" stopColor={c.light} /><stop offset="0.55" stopColor={c.main} /><stop offset="1" stopColor={c.dark} /></radialGradient>
            ))}
            <linearGradient id="lboard" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FFFDF7" /><stop offset="1" stopColor="#EFE6D2" /></linearGradient>
          </defs>
          <g transform={`rotate(${rotation} 7.5 7.5)`}>
            <rect x={0} y={0} width={15} height={15} rx={0.5} fill="url(#lboard)" />
            {YARDS.map(([r, c], k) => (
              <g key={k}>
                <rect x={c + 0.12} y={r + 0.12} width={5.76} height={5.76} rx={0.55} fill={LUDO_COLORS[k].main} />
                <rect x={c + 0.85} y={r + 0.85} width={4.3} height={4.3} rx={0.45} fill="#FFFDF7" stroke={LUDO_COLORS[k].dark} strokeWidth={0.06} />
                {[[1.75, 1.75], [1.75, 4.25], [4.25, 1.75], [4.25, 4.25]].map(([dr, dc], i) => <circle key={i} cx={c + dc} cy={r + dr} r={0.55} fill={LUDO_COLORS[k].light} stroke={LUDO_COLORS[k].main} strokeWidth={0.08} />)}
              </g>
            ))}
            {TRACK.map(([r, c], i) => {
              const start = i % 13 === 0 ? LUDO_COLORS[i / 13] : null;
              return (
                <g key={i}>
                  <rect x={c + 0.03} y={r + 0.03} width={0.94} height={0.94} rx={0.12} fill={start ? start.main : "#FFFFFF"} stroke="#D8CCB0" strokeWidth={0.04} />
                  {SAFE.includes(i) && <path d={STAR} transform={`translate(${c + 0.5} ${r + 0.5})`} fill={start ? "#FFFFFF" : "#CBB88A"} opacity={start ? 0.9 : 1} />}
                </g>
              );
            })}
            {LANES.map((lane, k) => lane.map(([r, c], i) => <rect key={`${k}-${i}`} x={c + 0.03} y={r + 0.03} width={0.94} height={0.94} rx={0.12} fill={LUDO_COLORS[k].main} stroke={LUDO_COLORS[k].dark} strokeWidth={0.04} />))}
            <polygon points="6,6 6,9 7.5,7.5" fill={LUDO_COLORS[0].main} />
            <polygon points="6,6 9,6 7.5,7.5" fill={LUDO_COLORS[1].main} />
            <polygon points="9,6 9,9 7.5,7.5" fill={LUDO_COLORS[2].main} />
            <polygon points="6,9 9,9 7.5,7.5" fill={LUDO_COLORS[3].main} />
            <circle cx={7.5} cy={7.5} r={0.55} fill="#FFFDF7" stroke="#D9AC45" strokeWidth={0.1} />
            {pieces.map((pc, k) => {
              const g = groups.get(pc.at.join(","))!;
              const idx = g.indexOf(k), many = g.length > 1;
              const off = many ? [[-0.2, -0.2], [0.2, 0.2], [0.2, -0.2], [-0.2, 0.2]][idx % 4] : [0, 0];
              const x = pc.at[1] + off[0], y = pc.at[0] + off[1], sc = many ? 0.72 : 1;
              const col = state.colors[pc.s];
              return (
                <g key={`${pc.s}-${pc.i}`} className={`ltok ${pc.ok ? "ok" : ""}`} style={{ transform: `translate(${x}px, ${y}px) scale(${sc})` }}
                  onClick={pc.ok ? () => onMove({ action: "move", token: pc.i }) : undefined} role={pc.ok ? "button" : undefined} aria-label={pc.ok ? `${t("games.ludo.token")} ${pc.i + 1}` : undefined} data-testid={pc.ok ? `ludo-token-${pc.i}` : undefined}>
                  {pc.ok && <circle className="lring" r={0.5} fill="none" stroke="#D9AC45" strokeWidth={0.1} />}
                  <ellipse cx={0.04} cy={0.12} rx={0.36} ry={0.28} fill="rgba(0,0,0,0.28)" />
                  <circle r={0.38} fill={`url(#ltok${col})`} stroke="#FFFFFF" strokeWidth={0.07} />
                  <circle r={0.17} fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth={0.05} />
                  <ellipse cx={-0.1} cy={-0.15} rx={0.12} ry={0.07} fill="rgba(255,255,255,0.7)" />
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      <div className="lpanel">
        <Die value={state.dice} rolling={rolling} color={turnColor.main} disabled={!canRoll} onRoll={() => { setRolling(true); timers.current.push(window.setTimeout(() => setRolling(false), 2500)); onMove({ action: "roll" }); }} label={t("games.ludo.roll")} />
        <div className="grow" style={{ minWidth: 0 }}>
          <b className="small" style={{ display: "block" }} role="status" data-testid="ludo-hint">{hint}</b>
          <div className="lplayers">
            {state.colors.map((c, s) => (
              <span key={s} className={`lplayer ${state.turn === s && !over ? "turn" : ""} ${state.out.includes(s) ? "out" : ""}`}>
                <i style={{ background: LUDO_COLORS[c].main }} />{nameOf(s)} · {state.tokens[s].filter((p) => p >= 56).length}/4
              </span>
            ))}
          </div>
        </div>
        <button className="dmute" onClick={toggleMute} aria-label={muted ? t("games.sound.on") : t("games.sound.off")} aria-pressed={!muted} data-testid="ludo-mute"><Icon name={muted ? "volume-off" : "volume"} size={16} /></button>
      </div>
    </div>
  );
}
