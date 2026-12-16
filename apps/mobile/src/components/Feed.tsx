import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { FlatList, RefreshControl, View } from "react-native";
import { api, isTransientError, onReconnected } from "../lib/api";
import { C, S } from "../lib/theme";
import { Empty, ErrorState, Loading, PostSkeleton } from "./ui";
import { Appear } from "./motion";
import { PostCard, type Post } from "./Post";

/** خلاصة بتمرير لا نهائي: تدعم nextCursor (الزمنية) و nextPage (المرتّبة) */
export function Feed({ path, query, emptyTitle, header }: { path: string; query?: Record<string, string>; emptyTitle: string; header?: ReactElement }) {
  const [items, setItems] = useState<Post[]>([]);
  const [next, setNext] = useState<{ cursor?: string; page?: number } | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error" | "more" | "refresh">("loading");
  const [error, setError] = useState<unknown>(null);
  const key = path + JSON.stringify(query ?? {});
  const seq = useRef(0);
  const load = useCallback(async (n: { cursor?: string; page?: number } | null, mode: "loading" | "more" | "refresh") => {
    const my = ++seq.current;
    if (mode === "loading") setItems([]);
    setState(mode);
    try {
      const r = await api<{ items: Post[]; nextCursor?: string | null; nextPage?: number | null }>(path, { query: { ...query, cursor: n?.cursor, page: n?.page } });
      if (my !== seq.current) return;
      setItems((x) => (n ? [...x, ...r.items.filter((i) => !x.some((y) => y.id === i.id))] : r.items));
      setNext(r.nextCursor ? { cursor: r.nextCursor } : r.nextPage != null ? { page: r.nextPage } : null);
      setState("ready");
    } catch (e) { if (my === seq.current) { setError(e); setState("error"); } }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(null, "loading"); }, [load]);
  // حظر أو كتم مؤلف: تختفي منشوراته وإعادات نشر محتواه من الخلاصة فوراً
  const hideAuthor = useCallback((aid: string) => setItems((x) => x.filter((p) => p.author?.id !== aid && p.repostOf?.author?.id !== aid)), []);
  // تعثّرت الخلاصة بسبب الشبكة؟ تُعاد تلقائياً حين يعود الاتصال (من حيث توقفت)
  const stalled = state === "error" && isTransientError(error);
  useEffect(() => (stalled ? onReconnected(() => { void (items.length && next ? load(next, "more") : load(null, "loading")); }) : undefined), [stalled, items.length, next, load]);
  // أثناء التحميل الأول: هياكل منشورات لامعة بدل مؤشر دوّار (يعرف المستخدم شكل ما سيظهر)
  const body = state === "loading" ? <View style={{ gap: S(2) }} accessibilityLabel="loading"><PostSkeleton /><PostSkeleton /><PostSkeleton /></View> : state === "error" && !items.length ? <ErrorState error={error} onRetry={() => load(null, "loading")} /> : <Empty icon="inbox" title={emptyTitle} />;
  return (
    <FlatList
      data={state === "loading" ? [] : items}
      keyExtractor={(p) => p.id}
      renderItem={({ item, index }) => <Appear index={index} id={`post:${item.id}`}><PostCard post={item} onRemoved={(id) => setItems((x) => x.filter((p) => p.id !== id))} onAuthorHidden={hideAuthor} /></Appear>}
      contentContainerStyle={{ padding: S(2), gap: S(2), flexGrow: 1 }}
      ListHeaderComponent={header}
      ListEmptyComponent={body}
      ListFooterComponent={state === "more" ? <View style={{ height: 80 }}><Loading label=" " /></View> : undefined}
      onEndReachedThreshold={0.6}
      onEndReached={() => { if (next && state === "ready") load(next, "more"); }}
      refreshControl={<RefreshControl refreshing={state === "refresh"} onRefresh={() => load(null, "refresh")} tintColor={C.purple} colors={[C.purple]} />}
      removeClippedSubviews
    />
  );
}
