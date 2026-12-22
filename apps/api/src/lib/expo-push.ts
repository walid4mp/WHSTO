import { inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";

/**
 * إرسال عبر Expo Push Service (لأجهزة سجّلت Expo Push Token).
 * Expo يسلّم إلى FCM باستخدام مفتاح FCM V1 المرفوع في بيانات اعتماد Android على Expo،
 * لذلك لا يحتاج الخادم أي سر إضافي؛ EXPO_ACCESS_TOKEN اختياري (فقط إذا فُعّل "Enhanced push security" في Expo).
 * المسار القديم (رمز FCM أصلي عبر Firebase Admin) يبقى يعمل للأجهزة التي لم تتحدث بعد.
 */
const BASE = () => (config.EXPO_PUSH_URL ?? "https://api.expo.dev/v2/push").replace(/\/$/, "");
export const isExpoToken = (t: string) => /^Expo(nent)?PushToken\[[^\]]+\]$/.test(t);

export type ExpoMessage = {
  to: string; title: string; body: string; data: Record<string, string>; sound: "default"; priority: "high";
  channelId: string; ttl: number; badge?: number;
};

type Ticket = { status: "ok"; id: string } | { status: "error"; message?: string; details?: { error?: string } };
type Receipt = { status: "ok" } | { status: "error"; message?: string; details?: { error?: string } };

/** آخر نتيجة حقيقية من Expo (للوحة الإدارة): بلا رموز ولا محتوى */
const stats = { sent: 0, failed: 0, lastOkAt: null as string | null, lastError: null as null | { code: string; at: string } };
export const expoStats = () => ({ ...stats, accessToken: !!config.EXPO_ACCESS_TOKEN });
function noteError(code: string) { stats.failed++; stats.lastError = { code, at: new Date().toISOString() }; console.error(`[expo-push] ${code}`); }

async function post<T>(path: string, body: unknown, fetchImpl: typeof fetch = fetch): Promise<T> {
  const r = await fetchImpl(`${BASE()}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", ...(config.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${config.EXPO_ACCESS_TOKEN}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await r.json().catch(() => null)) as { data?: T; errors?: Array<{ code?: string }> } | null;
  if (!r.ok || !j?.data) throw new Error(j?.errors?.[0]?.code ?? `http_${r.status}`);
  return j.data;
}

export type ExpoResult = { tokenId: string; ok: boolean; error?: string };
/**
 * يرسل الرسائل (دفعات من 100) ويعيد نتيجة كل رمز. الرموز الميتة (DeviceNotRegistered) تُحذف فوراً،
 * وبعد دقيقة تُقرأ الإيصالات: هي التي تكشف أخطاء التسليم الفعلي من FCM (مثل InvalidCredentials).
 */
export async function sendExpo(items: Array<{ tokenId: string; msg: ExpoMessage }>, opts: { fetchImpl?: typeof fetch; receiptDelayMs?: number } = {}): Promise<ExpoResult[]> {
  const out: ExpoResult[] = [];
  const dead: string[] = [];
  const pending = new Map<string, string>(); // ticketId → tokenId
  for (let i = 0; i < items.length; i += 100) {
    const chunk = items.slice(i, i + 100);
    let tickets: Ticket[];
    try { tickets = await post<Ticket[]>("send", chunk.map((c) => c.msg), opts.fetchImpl); }
    catch (e) { const code = (e as Error).message; noteError(`send_failed:${code}`); chunk.forEach((c) => out.push({ tokenId: c.tokenId, ok: false, error: code })); continue; }
    tickets.forEach((t, j) => {
      const tokenId = chunk[j].tokenId;
      if (t.status === "ok") { stats.sent++; stats.lastOkAt = new Date().toISOString(); pending.set(t.id, tokenId); out.push({ tokenId, ok: true }); return; }
      const code = t.details?.error ?? "unknown";
      if (code === "DeviceNotRegistered") dead.push(tokenId); else noteError(code);
      out.push({ tokenId, ok: false, error: code });
    });
  }
  if (dead.length) await db.delete(schema.pushTokens).where(inArray(schema.pushTokens.id, dead));
  if (pending.size) {
    const delay = opts.receiptDelayMs ?? 60_000;
    const check = () => checkReceipts(pending, opts.fetchImpl).catch((e) => noteError(`receipts_failed:${(e as Error).message}`));
    if (delay <= 0) await check(); else setTimeout(check, delay).unref();
  }
  return out;
}

async function checkReceipts(pending: Map<string, string>, fetchImpl?: typeof fetch) {
  const ids = [...pending.keys()];
  const dead: string[] = [];
  for (let i = 0; i < ids.length; i += 300) {
    const receipts = await post<Record<string, Receipt>>("getReceipts", { ids: ids.slice(i, i + 300) }, fetchImpl);
    for (const [id, r] of Object.entries(receipts)) {
      if (r.status === "ok") continue;
      const code = r.details?.error ?? "unknown";
      if (code === "DeviceNotRegistered") dead.push(pending.get(id)!); else noteError(`receipt:${code}`);
    }
  }
  if (dead.length) await db.delete(schema.pushTokens).where(inArray(schema.pushTokens.id, dead));
}

/** فحص فعلي لخدمة Expo Push دون إرسال لأحد: رمز وهمي يجب أن يُرفض بـ DeviceNotRegistered (أي أن الخدمة تردّ وتقبل الطلب) */
let health: { at: number; body: Record<string, unknown> } | null = null;
export async function expoHealth(maxAgeMs = 10 * 60_000) {
  if (health && Date.now() - health.at < maxAgeMs) return health.body;
  let body: Record<string, unknown>;
  try {
    const [t] = await post<Ticket[]>("send", [{ to: "ExponentPushToken[whsto-health-check-0000]", title: "WHSTO", body: "health" }]);
    const code = t.status === "error" ? t.details?.error : "ok";
    body = { ok: code === "DeviceNotRegistered", reachable: true, accessToken: !!config.EXPO_ACCESS_TOKEN, ...(code === "DeviceNotRegistered" ? {} : { error: code }), lastError: stats.lastError };
  } catch (e) { body = { ok: false, reachable: false, error: (e as Error).message }; }
  health = { at: Date.now(), body };
  return body;
}
