import { useState } from "react";
import { useI18n } from "../../lib/i18n";

type Tile = [number, number];
export type DominoView = {
  line: Tile[]; hand: Tile[]; handCounts: number[]; boneyardCount: number; turn: number;
  winnerSeat: number | null; draw: boolean; reason: string | null; canPlay: boolean;
  pips: number[] | null; revealed: Tile[][] | null;
};

const PIPS: Record<number, number[]> = { 0: [], 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const Half = ({ n }: { n: number }) => <span className="dhalf">{Array.from({ length: 9 }, (_, i) => <i key={i} className={PIPS[n].includes(i) ? "on" : ""} />)}</span>;

export function DominoTile({ t, vertical, onClick, disabled, dim }: { t: Tile; vertical?: boolean; onClick?: () => void; disabled?: boolean; dim?: boolean }) {
  const cls = `dtile ${vertical ? "v" : ""} ${t[0] === t[1] ? "dbl" : ""} ${dim ? "dim" : ""}`;
  const body = <><Half n={t[0]} /><span className="dbar" /><Half n={t[1]} /></>;
  return onClick
    ? <button className={cls} onClick={onClick} disabled={disabled} aria-label={`${t[0]}-${t[1]}`}>{body}</button>
    : <span className={cls} aria-label={`${t[0]}-${t[1]}`}>{body}</span>;
}

/** طاولة الدومينو: الخادم يرسل يدك فقط، وعدد قطع الخصم والمخزون */
export function DominoTable({ state, seat, canMove, onMove, spectator = false }: { state: DominoView; seat: number; canMove: boolean; onMove: (m: { action: "play" | "draw" | "pass"; tile?: Tile; side?: "left" | "right" }) => void; spectator?: boolean }) {
  const { t } = useI18n();
  const [choose, setChoose] = useState<Tile | null>(null);
  const ends = state.line.length ? [state.line[0][0], state.line[state.line.length - 1][1]] : null;
  const fitsLeft = (x: Tile) => !!ends && (x[0] === ends[0] || x[1] === ends[0]);
  const fitsRight = (x: Tile) => !!ends && (x[0] === ends[1] || x[1] === ends[1]);
  const fits = (x: Tile) => !ends || fitsLeft(x) || fitsRight(x);
  const play = (x: Tile) => {
    if (ends && fitsLeft(x) && fitsRight(x) && ends[0] !== ends[1]) { setChoose(x); return; }
    onMove({ action: "play", tile: x, side: !ends ? undefined : fitsRight(x) ? "right" : "left" });
  };
  const opp = 1 - seat;
  return (
    <div className="stack">
      <div className="small muted">{t("games.domino.boneyard", { n: state.boneyardCount })}</div>
      {state.revealed && !spectator && <div className="dhand" dir="ltr">{state.revealed[opp].map((x, i) => <DominoTile key={i} t={x} vertical dim />)}</div>}
      <div className="dline card" dir="ltr">
        {state.line.length === 0 ? <span className="muted small">—</span> : state.line.map((x, i) => <DominoTile key={i} t={x} vertical={x[0] === x[1]} />)}
      </div>
      {choose && ends && (
        <div className="row" style={{ justifyContent: "center" }}>
          <button className="btn btn-sm" onClick={() => { onMove({ action: "play", tile: choose, side: "left" }); setChoose(null); }}>{t("games.domino.placeOn", { n: ends[0] })}</button>
          <button className="btn btn-sm" onClick={() => { onMove({ action: "play", tile: choose, side: "right" }); setChoose(null); }}>{t("games.domino.placeOn", { n: ends[1] })}</button>
          <button className="btn btn-ghost btn-sm" onClick={() => setChoose(null)}>{t("common.cancel")}</button>
        </div>
      )}
      {spectator ? state.revealed && state.revealed.map((h, k) => <div key={k} className="dhand" dir="ltr">{h.map((x, i) => <DominoTile key={i} t={x} vertical dim />)}</div>) : <>
      <div className="small"><b>{t("games.domino.yourHand")}</b></div>
      <div className="dhand" dir="ltr">
        {state.hand.map((x, i) => <DominoTile key={`${x[0]}${x[1]}${i}`} t={x} vertical onClick={() => play(x)} disabled={!canMove || !fits(x)} dim={canMove && !fits(x)} />)}
      </div></>}
      {canMove && !state.canPlay && (
        <div className="row" style={{ justifyContent: "center" }}>
          <span className="small muted">{t("games.domino.noMove")}</span>
          {state.boneyardCount > 0
            ? <button className="btn btn-primary btn-sm" onClick={() => onMove({ action: "draw" })}>{t("games.domino.draw")}</button>
            : <button className="btn btn-primary btn-sm" onClick={() => onMove({ action: "pass" })}>{t("games.domino.pass")}</button>}
        </div>
      )}
      {state.pips && <p className="small muted" style={{ textAlign: "center" }}>{t("games.domino.pips", { a: state.pips[seat], b: state.pips[opp] })}</p>}
    </div>
  );
}
