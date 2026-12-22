/** تخزين صندوق الصادر في معاينة الويب */
const K = "whsto.outbox.v1";
export const readOutbox = async (): Promise<string | null> => globalThis.localStorage?.getItem(K) ?? null;
export const writeOutbox = async (v: string) => { globalThis.localStorage?.setItem(K, v); };
