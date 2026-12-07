/**
 * مشتريات داخل التطبيق (Google Play Billing / StoreKit) عبر expo-iap.
 * القاعدة: لا يُضاف أي رصيد إلا بعد تحقق خادم WHSTO من المتجر مباشرة.
 * لا نُنهي المعاملة (finishTransaction) إلا بعد نجاح التحقق، حتى تُعاد المحاولة لاحقاً إن فشل الاتصال،
 * ولا تضيع عملية دفع ناجحة إذا أُغلق التطبيق قبل التأكيد.
 */
import { Platform } from "react-native";
import { endConnection, fetchProducts, finishTransaction, getAvailablePurchases, initConnection, purchaseErrorListener, purchaseUpdatedListener, requestPurchase, type Purchase } from "expo-iap";
import { api, ApiError } from "./api";

export type StoreProduct = { id: string; displayPrice: string };
export const iapSupported = true;
type Result = { ok: boolean; coins?: number; code?: string };
const listeners = new Set<(r: Result) => void>();
const emit = (r: Result) => listeners.forEach((l) => l(r));
let subs: { remove: () => void }[] = [];
let connected = false;

async function verifyAndFinish(p: Purchase): Promise<Result> {
  try {
    const r = Platform.OS === "android"
      ? await api<{ payment: { coinsCredited?: number } }>("/wallet/recharge/google", { body: { productId: p.productId, purchaseToken: p.purchaseToken } })
      : await api<{ payment: { coinsCredited?: number } }>("/wallet/recharge/apple", { body: { transactionId: p.id } });
    await finishTransaction({ purchase: p, isConsumable: true });
    return { ok: true, coins: r.payment.coinsCredited };
  } catch (e) {
    // 409/403 = المعاملة مسجلة لحساب آخر: لا نُنهيها ولا نضيف شيئاً
    return { ok: false, code: e instanceof ApiError ? e.code : "error" };
  }
}

export async function connectStore() {
  if (connected) return;
  await initConnection();
  connected = true;
  subs.push(purchaseUpdatedListener(async (p) => { emit(await verifyAndFinish(p)); }));
  subs.push(purchaseErrorListener((err) => { emit({ ok: false, code: String(err.code) === "user-cancelled" ? "cancelled" : "store_error" }); }));
}
export async function disconnectStore() {
  subs.forEach((s) => s.remove()); subs = [];
  if (connected) { connected = false; await endConnection().catch(() => {}); }
}
export async function loadProducts(skus: string[]): Promise<StoreProduct[]> {
  if (!skus.length) return [];
  const list = await fetchProducts({ skus, type: "in-app" });
  return ((list ?? []) as { id: string; displayPrice: string }[]).map((p) => ({ id: p.id, displayPrice: p.displayPrice }));
}
export async function buy(sku: string) {
  await requestPurchase({ request: { apple: { sku }, google: { skus: [sku] } }, type: "in-app" });
}
export function onPurchase(cb: (r: Result) => void) { listeners.add(cb); return () => { listeners.delete(cb); }; }
/** يعيد التحقق من مشتريات لم تُنهَ (مثلاً انقطع الاتصال بعد الدفع) */
export async function retryPending() {
  const pending = await getAvailablePurchases().catch(() => [] as Purchase[]);
  for (const p of pending) { const r = await verifyAndFinish(p); if (r.ok) emit(r); }
}
