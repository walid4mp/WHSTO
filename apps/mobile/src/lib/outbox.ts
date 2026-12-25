import { api, ApiError } from "./api";
import { readOutbox, writeOutbox } from "./outboxStore";

/**
 * صندوق الصادر للرسائل النصية: كل رسالة تأخذ معرّفاً ثابتاً (clientId) عند الكتابة، فإعادة الإرسال
 * بعد انقطاع أو فشل لا تُنشئ نسخة ثانية (الخادم يعيد الرسالة نفسها لنفس المعرّف).
 * ما لم يُرسل يُحفظ على الجهاز ويُرسل تلقائياً عند عودة الاتصال، ولا يضيع النص إن أُغلق التطبيق.
 */
export type OutItem = { clientId: string; conversationId: string; body: string; replyToId?: string; createdAt: string; state: "pending" | "failed"; error?: string;
  /** خيارات الرسالة (حماية، حذف تلقائي): يتحقق منها الخادم ويحسب أوقاتها عند الإرسال الفعلي */
  extra?: Record<string, unknown> };
type Listener = (e: { type: "sent"; item: OutItem; message: any } | { type: "changed"; item: OutItem }) => void;

let items: OutItem[] | null = null;
const listeners = new Set<Listener>();
let flushing: Promise<void> | null = null;

async function load() {
  if (items) return items;
  try { items = JSON.parse((await readOutbox()) ?? "[]"); } catch { items = []; }
  if (!Array.isArray(items)) items = [];
  return items!;
}
const save = () => writeOutbox(JSON.stringify(items ?? []));
export const onOutbox = (l: Listener) => { listeners.add(l); return () => { listeners.delete(l); }; };
const emit = (e: Parameters<Listener>[0]) => listeners.forEach((l) => l(e));

export async function pendingFor(conversationId: string) { return (await load()).filter((i) => i.conversationId === conversationId); }

/** الأخطاء التي لا تفيد معها إعادة المحاولة (مرفوضة من الخادم) */
const permanent = (e: unknown) => e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;

async function sendOne(it: OutItem) {
  try {
    const r = await api<{ message: any }>(`/conversations/${it.conversationId}/messages`, { body: { ...(it.extra ?? {}), body: it.body, clientId: it.clientId, replyToId: it.replyToId } });
    items = (items ?? []).filter((x) => x.clientId !== it.clientId); await save();
    emit({ type: "sent", item: it, message: r.message });
    return true;
  } catch (e) {
    const failed = permanent(e);
    it.state = "failed"; it.error = failed ? (e as ApiError).code : "network";
    await save(); emit({ type: "changed", item: { ...it } });
    return !failed ? false : true; // خطأ دائم: لا يوقف باقي الصادر
  }
}

/** يضيف رسالة ويحاول إرسالها فوراً */
export async function enqueue(it: Omit<OutItem, "state">) {
  await load();
  const item: OutItem = { ...it, state: "pending" };
  items!.push(item); await save();
  emit({ type: "changed", item: { ...item } });
  await flushOutbox();
}

/** إعادة محاولة رسالة بعينها (بنفس المعرّف) */
export async function retry(clientId: string) {
  const it = (await load()).find((x) => x.clientId === clientId);
  if (!it) return;
  it.state = "pending"; it.error = undefined; await save(); emit({ type: "changed", item: { ...it } });
  await sendOne(it);
}
export async function discard(clientId: string) {
  await load(); items = items!.filter((x) => x.clientId !== clientId); await save();
}

let retryTimer: ReturnType<typeof setTimeout> | null = null;
let backoff = 0;
/** إعادة محاولة تلقائية بتباعد متزايد (3ث ← 30ث) ما دام في الصادر رسائل لم تصل بسبب الشبكة */
function scheduleRetry() {
  if (retryTimer) return;
  const wait = Math.min(30_000, 3000 * 2 ** backoff++);
  retryTimer = setTimeout(() => { retryTimer = null; void flushOutbox(); }, wait);
}

/** يرسل الصادر بالترتيب؛ يتوقف عند أول خطأ شبكة ويُعيد المحاولة لاحقاً، أو فور عودة الاتصال */
export function flushOutbox(): Promise<void> {
  if (flushing) return flushing;
  flushing = (async () => {
    const list = [...(await load())].filter((i) => i.state === "pending" || i.error === "network");
    let blocked = false;
    for (const it of list) if (!(await sendOne(it))) { blocked = true; break; }
    if (blocked) scheduleRetry();
    else { backoff = 0; if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; } }
  })().finally(() => { flushing = null; });
  return flushing;
}

// المتصفح (معاينة الويب) يعلن عودة الشبكة مباشرة
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("online", () => { backoff = 0; void flushOutbox(); });
}
