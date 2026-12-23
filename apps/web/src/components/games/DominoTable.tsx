import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { gameSoundMuted, playGameSound, setGameSoundMuted } from "../../lib/tones";
import { Icon } from "../Icon";

type Tile = [number, number];
export type DominoView = {
  line: Tile[]; hand: Tile[]; handCounts: number[]; boneyardCount: number; turn: number;
  winnerSeat: number | null; draw: boolean; reason: string | null; canPlay: boolean;
  pips: number[] | null; revealed: Tile[][] | null;
};

const PIPS: Record<number, number[]> = { 0: [], 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
/** في القطعة الأفقية يدور نمط النقاط معها (الستة صفّان من ثلاث كما في القطع الحقيقية) */
const Half = ({ n, flat }: { n: number; flat?: boolean }) => <span className="dhalf">{Array.from({ length: 9 }, (_, i) => <i key={i} className={PIPS[n].includes(flat ? (i % 3) * 3 + Math.floor(i / 3) : i) ? "on" : ""} />)}</span>;

export function DominoTile({ t, vertical, onClick, disabled, dim, playable, fresh, size }: { t: Tile; vertical?: boolean; onClick?: () => void; disabled?: boolean; dim?: boolean; playable?: boolean; fresh?: boolean; size?: number }) {
  const cls = `dtile ${vertical ? "v" : ""} ${t[0] === t[1] ? "dbl" : ""} ${dim ? "dim" : ""} ${playable ? "ok" : ""} ${fresh ? "fresh" : ""}`;
  const style = size ? ({ "--u": `${size}px` } as React.CSSProperties) : undefined;
  const body = <><Half n={t[0]} flat={!vertical} /><span className="dbar"><span className="dpin" /></span><Half n={t[1]} flat={!vertical} /></>;
  return onClick
    ? <button className={cls} style={style} onClick={onClick} disabled={disabled} aria-label={`${t[0]}-${t[1]}`}>{body}</button>
    : <span className={cls} style={style} aria-label={`${t[0]}-${t[1]}`}>{body}</span>;
}

/** ظهر القطعة (لأيدي الخصوم): بنفسجي بإطار ذهبي */
const Back = () => <span className="dback" aria-hidden />;

type Placed = { t: Tile; i: number; dbl: boolean };
/**
 * يرتّب السلسلة على شكل ثعبان: صفوف تملأ عرض الطاولة، والصف التالي يعود بالاتجاه المعاكس
 * (القطع فيه مقلوبة حتى تتلاصق الأرقام المتطابقة)، فتبقى السلسلة الطويلة مقروءة على الهاتف.
 */
function snake(line: Tile[], width: number, u: number) {
  const gap = 3, wN = 2 * u + 2, wD = u;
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
  const [muted, setMuted] = useState(gameSoundMuted);
  const felt = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  useLayoutEffect(() => {
    const el = felt.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el); return () => ro.disconnect();
  }, []);

  // الأصوات وإبراز آخر قطعة: نقارن بالحالة السابقة (كل اللاعبين، وليس نقلاتك فقط)
  const prev = useRef({ len: state.line.length, first: state.line[0], bone: state.boneyardCount, win: state.winnerSeat });
  const [fresh, setFresh] = useState<number | null>(null);
  useEffect(() => {
    const p = prev.current, len = state.line.length;
    if (len > p.len) {
      setFresh(p.first && state.line[0] !== p.first && (state.line[0][0] !== p.first[0] || state.line[0][1] !== p.first[1]) ? 0 : len - 1);
      playGameSound("tile");
    } else if (state.boneyardCount < p.bone) playGameSound("draw");
    const won = state.winnerSeat !== null && p.win === null && !spectator && (teams ? state.winnerSeat % 2 === seat % 2 : state.winnerSeat === seat);
    if (won) playGameSound("home");
    prev.current = { len, first: state.line[0], bone: state.boneyardCount, win: state.winnerSeat };
  }, [state.line, state.boneyardCount, state.winnerSeat, seat, spectator, teams]);

  const ends = state.line.length ? [state.line[0][0], state.line[state.line.length - 1][1]] : null;
  const fitsLeft = (x: Tile) => !!ends && (x[0] === ends[0] || x[1] === ends[0]);
  const fitsRight = (x: Tile) => !!ends && (x[0] === ends[1] || x[1] === ends[1]);
  const fits = (x: Tile) => !ends || fitsLeft(x) || fitsRight(x);
  const play = (x: Tile) => {
    if (ends && fitsLeft(x) && fitsRight(x) && ends[0] !== ends[1]) { setChoose(x); return; }
    onMove({ action: "play", tile: x, side: !ends ? undefined : fitsRight(x) ? "right" : "left" });
  };
  const n = state.handCounts.length;
  const others = Array.from({ length: n }, (_, i) => i).filter((i) => spectator || i !== seat);
  // النقاط: لكل لاعب في الثنائي، ولكل فريق في الرباعي (فريقك أولاً)
  const pipsLine = state.pips ? (teams && n === 4
    ? t("games.domino.pips", { a: state.pips[seat % 2] + state.pips[(seat % 2) + 2], b: state.pips[1 - (seat % 2)] + state.pips[3 - (seat % 2)] })
    : n === 2 ? t("games.domino.pips", { a: state.pips[seat], b: state.pips[1 - seat] })
    : state.pips.map((x, i) => `${names?.[i] ?? i + 1}: ${x}`).join(" · ")) : null;

  const u = Math.max(18, Math.min(32, Math.floor(width / 15)));
  const handU = Math.max(24, Math.min(38, Math.floor(width / 12)));
  const rows = snake(state.line, width, u);
  const over = state.winnerSeat !== null || state.draw;
  const toggleMute = () => { const m = !muted; setMuted(m); setGameSoundMuted(m); if (!m) playGameSound("tile"); };

  return (
    <div className="domino" data-testid="domino-table">
      <div className="dopps">
        {others.map((k) => (
          <div key={k} className={`dopp ${!over && state.turn === k ? "turn" : ""} ${teams && k % 2 === seat % 2 ? "mate" : ""}`} data-testid={`domino-opp-${k}`}>
            <span className="dopp-name ellipsis">{names?.[k] || `${k + 1}`}</span>
            {state.revealed
              ? <div className="dhand mini" dir="ltr">{state.revealed[k].map((x, i) => <DominoTile key={i} t={x} vertical dim size={14} />)}</div>
              : <div className="dbacks" dir="ltr" aria-label={String(state.handCounts[k])}>{Array.from({ length: Math.min(state.handCounts[k], 10) }, (_, i) => <Back key={i} />)}<b>{state.handCounts[k]}</b></div>}
          </div>
        ))}
      </div>

      <div className="dfelt-frame">
        <div className="dfelt" dir="ltr">
          <div className="dfelt-top">
            <span className="dbone" title={t("games.domino.boneyard", { n: state.boneyardCount })} data-testid="domino-boneyard"><Back /><Back /><b>{state.boneyardCount}</b></span>
            <button className="dmute" onClick={toggleMute} aria-label={muted ? t("games.sound.on") : t("games.sound.off")} aria-pressed={!muted} data-testid="domino-mute"><Icon name={muted ? "volume-off" : "volume"} size={16} /></button>
          </div>
          <div ref={felt} className="dline" data-testid="domino-line" style={{ "--u": `${u}px` } as React.CSSProperties}>
            {state.line.length === 0
              ? <span className="dempty">{canMove ? t("games.domino.startHint") : "—"}</span>
              : <div className="dsnake">{rows.map((row, r) => (
                <div key={r} className={`drow ${r % 2 ? "rev" : ""}`}>
                  {row.map(({ t: x, i, dbl }) => <DominoTile key={i} t={r % 2 && !dbl ? [x[1], x[0]] : x} vertical={dbl} fresh={fresh === i} />)}
                </div>
              ))}</div>}
          </div>
          {choose && ends && (
            <div className="dchoose">
              <button className="btn btn-gold btn-sm" onClick={() => { onMove({ action: "play", tile: choose, side: "left" }); setChoose(null); }}>{t("games.domino.placeOn", { n: ends[0] })}</button>
              <button className="btn btn-gold btn-sm" onClick={() => { onMove({ action: "play", tile: choose, side: "right" }); setChoose(null); }}>{t("games.domino.placeOn", { n: ends[1] })}</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setChoose(null)}>{t("common.cancel")}</button>
            </div>
          )}
        </div>
      </div>

      {spectator ? null : (
        <div className={`dtray ${!over && canMove ? "turn" : ""}`}>
          <div className="row between"><b className="small">{t("games.domino.yourHand")}</b>{!over && canMove && <span className="dturn-tag">{t("games.yourTurn")}</span>}</div>
          <div className="dhand" dir="ltr" data-testid="domino-hand">
            {state.hand.map((x, i) => <DominoTile key={`${x[0]}${x[1]}${i}`} t={x} vertical size={handU} onClick={() => play(x)} disabled={!canMove || !fits(x)} dim={canMove && !fits(x)} playable={canMove && fits(x)} />)}
          </div>
          {canMove && !state.canPlay && (
            <div className="row" style={{ justifyContent: "center" }}>
              <span className="small muted">{t("games.domino.noMove")}</span>
              {state.boneyardCount > 0
                ? <button className="btn btn-primary btn-sm" onClick={() => onMove({ action: "draw" })} data-testid="domino-draw">{t("games.domino.draw")}</button>
                : <button className="btn btn-primary btn-sm" onClick={() => onMove({ action: "pass" })} data-testid="domino-pass">{t("games.domino.pass")}</button>}
            </div>
          )}
        </div>
      )}
      {pipsLine && <p className="small muted" style={{ textAlign: "center" }}>{pipsLine}</p>}
    </div>
  );
}
