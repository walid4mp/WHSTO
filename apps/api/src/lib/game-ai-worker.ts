/** خيط منفصل لبحث الذكاء الاصطناعي: الحساب الثقيل (الشطرنج مثلاً) لا يوقف بقية الخادم */
import { parentPort } from "node:worker_threads";
import { aiDecide, type AiLevel } from "./game-ai.js";

parentPort?.on("message", (m: { id: number; slug: string; state: unknown; seat: number; level: AiLevel; seed: string; now: number }) => {
  try { parentPort!.postMessage({ id: m.id, result: aiDecide(m.slug, m.state, m.seat, m.level, m.seed, m.now) }); }
  catch (e) { parentPort!.postMessage({ id: m.id, error: (e as Error).message }); }
});
