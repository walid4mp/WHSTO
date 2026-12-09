/**
 * حالة رفع عدة ملفات في شاشة واحدة: تحضير ← رفع (نسبة مئوية) ← معالجة في الخادم ← جاهز، أو فشل مع إعادة المحاولة.
 * الملف المحلي يبقى محفوظاً في العنصر، فإعادة المحاولة لا تحتاج إعادة الاختيار، ولا يضيع شيء عند الفشل.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ImagePickerAsset } from "expo-image-picker";
import { api, isCancelled, uploadUri, waitReady, type MediaRef } from "./api";
import { checkFile, fileFromAsset, getLimits, type PickedFile, type Purpose } from "./media";
import { uuid } from "./uuid";

export type UpState = "preparing" | "uploading" | "processing" | "ready" | "error";
export type UpItem = { key: string; file: PickedFile; state: UpState; progress: number; media?: MediaRef; error?: unknown };

export function useUploads(purpose: Purpose, opts: { query?: Record<string, string>; max?: number } = {}) {
  const [items, setItemsState] = useState<UpItem[]>([]);
  // نسخة متزامنة من القائمة تقرؤها الدوال بين نقرتين قبل أن تتحدث الحالة (تُكتب مع الحالة دائماً، لا أثناء العرض)
  const itemsRef = useRef<UpItem[]>([]);
  const ctls = useRef(new Map<string, AbortController>());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; ctls.current.forEach((c) => c.abort()); }; }, []);
  const setItems = useCallback((next: UpItem[] | ((xs: UpItem[]) => UpItem[])) => {
    const v = typeof next === "function" ? next(itemsRef.current) : next;
    itemsRef.current = v;
    if (alive.current) setItemsState(v);
  }, []);
  const patch = useCallback((key: string, p: Partial<UpItem>) => {
    setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));
  }, [setItems]);

  const run = useCallback(async (key: string, file: PickedFile) => {
    ctls.current.get(key)?.abort();
    const c = new AbortController();
    ctls.current.set(key, c);
    patch(key, { state: "preparing", progress: 0, error: undefined, media: undefined });
    try {
      const up = await uploadUri(file, { purpose, ...opts.query }, { signal: c.signal, onProgress: (p) => patch(key, { state: "uploading", progress: p }) });
      patch(key, { state: "processing", progress: 1, media: up.media });
      // الفيديو الذي يحتاج تحويلاً قد يأخذ دقائق على الخادم المجاني
      const ready = up.media.status === "ready" ? up.media : await waitReady(up.media.id, file.kind === "video" ? 30 * 60_000 : 3 * 60_000, c.signal);
      patch(key, { state: "ready", media: ready });
    } catch (e) {
      if (!isCancelled(e)) patch(key, { state: "error", error: e });
    } finally {
      if (ctls.current.get(key) === c) ctls.current.delete(key);
    }
  }, [patch, purpose, opts.query]);

  /** يحذف من الخادم وسائط رُفعت ثم أزالها المستخدم قبل النشر (حتى لا تبقى ملفات يتيمة) */
  const discard = (it: UpItem) => {
    ctls.current.get(it.key)?.abort();
    if (it.media?.id) api(`/media/${it.media.id}`, { method: "DELETE" }).catch(() => {});
  };

  /** يضيف ملفات المنتقي بعد فحصها، ويعيد أول خطأ فحص (ملف مرفوض) ليعرضه المستدعي */
  const add = useCallback(async (assets: ImagePickerAsset[], replace = false): Promise<unknown> => {
    const l = await getLimits();
    let firstErr: unknown = null;
    const fresh: UpItem[] = [];
    for (const a of assets) {
      const file = fileFromAsset(a);
      const bad = checkFile(file, purpose, l);
      if (bad) { firstErr ??= bad; continue; }
      fresh.push({ key: uuid(), file, state: "preparing", progress: 0 });
    }
    if (!fresh.length) return firstErr;
    if (replace) itemsRef.current.forEach(discard);
    const next = (replace ? fresh : [...itemsRef.current, ...fresh]).slice(0, opts.max ?? 10);
    setItems(next);
    fresh.filter((f) => next.includes(f)).forEach((it) => void run(it.key, it.file));
    return firstErr;
  }, [purpose, run, opts.max, setItems]);

  const retry = useCallback((key: string) => {
    const it = itemsRef.current.find((x) => x.key === key);
    if (it) void run(key, it.file);
  }, [run]);
  const retryFailed = useCallback(() => itemsRef.current.filter((x) => x.state === "error").forEach((x) => void run(x.key, x.file)), [run]);
  const remove = useCallback((key: string) => {
    const it = itemsRef.current.find((x) => x.key === key);
    if (it) discard(it);
    setItems((xs) => xs.filter((x) => x.key !== key));
  }, [setItems]);
  /** بعد النشر الناجح: نفرغ القائمة دون حذف الوسائط (أصبحت جزءاً من المنشور) */
  const reset = useCallback(() => { ctls.current.forEach((c) => c.abort()); ctls.current.clear(); setItems([]); }, [setItems]);
  /** عند ترك المسودة (تغيير نوع المنشور): نلغي ونحذف ما رُفع */
  const clear = useCallback(() => { itemsRef.current.forEach(discard); setItems([]); }, [setItems]);

  const pending = items.some((x) => x.state === "preparing" || x.state === "uploading" || x.state === "processing");
  const failed = items.filter((x) => x.state === "error");
  const ready = items.filter((x) => x.state === "ready" && x.media);
  return { items, add, retry, retryFailed, remove, reset, clear, pending, failed, ready };
}
