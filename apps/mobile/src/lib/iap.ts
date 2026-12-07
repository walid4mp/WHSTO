/** معاينة الويب: لا توجد مشتريات متاجر. الشحن على الويب يتم من موقع WHSTO عبر Stripe. */
export type StoreProduct = { id: string; displayPrice: string };
export const iapSupported = false;
export async function connectStore(): Promise<void> { throw new Error("iap_unavailable"); }
export async function disconnectStore(): Promise<void> {}
export async function loadProducts(_skus: string[]): Promise<StoreProduct[]> { return []; }
export async function buy(_sku: string): Promise<void> { throw new Error("iap_unavailable"); }
export function onPurchase(_cb: (r: { ok: boolean; coins?: number; code?: string }) => void): () => void { return () => {}; }
export async function retryPending(): Promise<void> {}
