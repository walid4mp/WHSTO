/** محركات ألعاب يتحكم بها الخادم بالكامل (مضادة للغش: العميل يرسل الحركة فقط) */
export type Board = (number | null)[];
export interface TurnState { board: Board; turn: number; moves: number; winnerSeat: number | null; draw: boolean }

const lines3 = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

export const engines = {
  tictactoe: {
    init: (): TurnState => ({ board: Array(9).fill(null), turn: 0, moves: 0, winnerSeat: null, draw: false }),
    move(s: TurnState, seat: number, m: { cell?: number }): TurnState {
      if (s.winnerSeat !== null || s.draw) throw new Error("game_over");
      if (seat !== s.turn) throw new Error("not_your_turn");
      const c = m.cell;
      if (!Number.isInteger(c) || c! < 0 || c! > 8 || s.board[c!] !== null) throw new Error("illegal_move");
      const board = [...s.board]; board[c!] = seat;
      const won = lines3.some((l) => l.every((i) => board[i] === seat));
      const moves = s.moves + 1;
      return { board, turn: 1 - seat, moves, winnerSeat: won ? seat : null, draw: !won && moves === 9 };
    },
  },
  connect4: {
    init: (): TurnState => ({ board: Array(42).fill(null), turn: 0, moves: 0, winnerSeat: null, draw: false }),
    move(s: TurnState, seat: number, m: { column?: number }): TurnState {
      if (s.winnerSeat !== null || s.draw) throw new Error("game_over");
      if (seat !== s.turn) throw new Error("not_your_turn");
      const col = m.column;
      if (!Number.isInteger(col) || col! < 0 || col! > 6) throw new Error("illegal_move");
      const board = [...s.board];
      let row = -1;
      for (let r = 5; r >= 0; r--) if (board[r * 7 + col!] === null) { row = r; break; }
      if (row < 0) throw new Error("illegal_move");
      board[row * 7 + col!] = seat;
      const at = (r: number, c: number) => (r >= 0 && r < 6 && c >= 0 && c < 7 ? board[r * 7 + c] : undefined);
      const won = [[0, 1], [1, 0], [1, 1], [1, -1]].some(([dr, dc]) => {
        let n = 1;
        for (const sgn of [1, -1]) for (let k = 1; k < 4 && at(row + dr * k * sgn, col! + dc * k * sgn) === seat; k++) n++;
        return n >= 4;
      });
      const moves = s.moves + 1;
      return { board, turn: 1 - seat, moves, winnerSeat: won ? seat : null, draw: !won && moves === 42 };
    },
  },
} as const;
export type EngineSlug = keyof typeof engines;
export const isTurnBased = (slug: string): slug is EngineSlug => slug in engines;
