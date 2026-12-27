import { afterEach, describe, expect, it, vi } from "vitest";
import { chess, parseTimeControl } from "../src/lib/chess.js";

afterEach(() => vi.restoreAllMocks());
const at = (t: number) => vi.spyOn(Date, "now").mockReturnValue(t);

describe("ساعة الشطرنج", () => {
  it("بلا نظام وقت: لا ساعة ولا مؤقت", () => {
    const s = chess.init({ timeControl: "none" });
    expect(s.clock).toBeNull();
    expect(chess.nextAt(s)).toBeNull();
    expect(parseTimeControl("7+7")).toBeNull();
  });

  it("يخصم الوقت المستهلك ويضيف الزيادة لصاحب الحركة فقط", () => {
    at(1_000_000);
    let s = chess.init({ timeControl: "3+2" });
    expect(s.left).toEqual([180_000, 180_000]);
    at(1_010_000); // الأبيض فكّر 10 ثوانٍ
    s = chess.move(s, 0, { from: "e2", to: "e4" });
    expect(s.left).toEqual([172_000, 180_000]);
    expect(s.clockStart).toBe(1_010_000);
    expect(chess.nextAt(s)).toBe(1_010_000 + 180_000);
    const r = chess.redact(s, 1) as { clockNow?: number };
    expect(r.clockNow).toBe(1_010_000);
  });

  it("نفاد الوقت: يخسر صاحب الدور، والحركة المتأخرة لا تُقبل كحركة", () => {
    at(0);
    let s = chess.init({ timeControl: "1+0" });
    expect(chess.tick(s, 59_999)).toBeNull();
    const t = chess.tick(s, 60_000)!;
    expect(t.winnerSeat).toBe(1);
    expect(t.reason).toBe("timeout");
    expect(t.left![0]).toBe(0);
    at(61_000);
    s = chess.move(s, 0, { from: "e2", to: "e4" });
    expect(s.reason).toBe("timeout");
    expect(s.board[52]).toBe("P"); // لم تُنفَّذ الحركة
  });

  it("نفاد الوقت والخصم بلا مادة تكفي للكش مات: تعادل", () => {
    at(0);
    const s = chess.init({ timeControl: "1+0" });
    // الأسود (الخصم) يملك ملكاً وفيلاً فقط
    const board = Array(64).fill(null); board[60] = "K"; board[59] = "Q"; board[4] = "k"; board[2] = "b";
    const t = chess.tick({ ...s, board }, 60_000)!;
    expect(t.draw).toBe(true);
    expect(t.reason).toBe("timeout_insufficient");
  });

  it("مباراة تنتظر القبول: الساعة لا تبدأ قبل البدء الفعلي", () => {
    const s = chess.init({ timeControl: "5+0", start: false });
    expect(s.clockStart).toBeNull();
    expect(chess.nextAt(s)).toBeNull();
  });
});
