/**
 * تشغيل قرار الذكاء الاصطناعي خارج الخيط الرئيسي في الإنتاج (Worker).
 * أثناء التطوير والاختبار (ملفات .ts عبر tsx/vitest) يعمل القرار في الخيط نفسه.
 */
import { Worker } from "node:worker_threads";
import { aiDecide, type AiAction, type AiLevel } from "./game-ai.js";

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (r: AiAction | null) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
const compiled = import.meta.url.endsWith(".js");

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./game-ai-worker.js", import.meta.url));
  worker.unref();
  worker.on("message", (m: { id: number; result?: AiAction | null; error?: string }) => {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    clearTimeout(p.timer);
    if (m.error) p.reject(new Error(m.error)); else p.resolve(m.result ?? null);
  });
  const reset = (e: Error) => { worker = null; for (const [id, p] of pending) { clearTimeout(p.timer); p.reject(e); pending.delete(id); } };
  worker.on("error", reset);
  worker.on("exit", () => reset(new Error("ai_worker_exit")));
  return worker;
}

export function decideAsync(slug: string, state: unknown, seat: number, level: AiLevel, seed: string): Promise<AiAction | null> {
  const now = Date.now();
  if (!compiled) return Promise.resolve(aiDecide(slug, state, seat, level, seed, now));
  return new Promise((resolve, reject) => {
    const id = ++seq;
    // مهلة أمان: إن تعطل الخيط نعود للحساب المباشر بدل أن تتوقف المباراة
    const timer = setTimeout(() => { pending.delete(id); resolve(aiDecide(slug, state, seat, level, seed, now)); }, 15_000);
    pending.set(id, { resolve, reject, timer });
    getWorker().postMessage({ id, slug, state, seat, level, seed, now });
  });
}
