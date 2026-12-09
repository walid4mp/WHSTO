import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, View, useWindowDimensions, type ListViewToken } from "react-native";
import { router, useIsFocused } from "expo-router";
import { useBottomTabBarHeight } from "expo-router/tabs";
import { api, isTransientError, onReconnected } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { fmtNum } from "@whsto/i18n";
import { VideoBlock, type Post } from "../../components/Post";
import { Avatar, Empty, ErrorState, Loading, Row, Screen, Txt, useToast } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { C, S } from "../../lib/theme";

/** Reels: فيديو عمودي بملء الشاشة، يعمل المقطع الظاهر فقط، والمشاهدات تُسجَّل فعلياً في الخادم */
export default function Reels() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const focused = useIsFocused();
  const tabH = useBottomTabBarHeight();
  const { height: winH } = useWindowDimensions();
  const [h, setH] = useState(winH - tabH);
  const [items, setItems] = useState<Post[]>([]);
  const [page, setPage] = useState<number | null>(0);
  const [state, setState] = useState<"loading" | "ready" | "error" | "more">("loading");
  const [error, setError] = useState<unknown>(null);
  const [active, setActive] = useState(0);
  const started = useRef<{ id: string; at: number } | null>(null);

  const load = useCallback(async (p: number) => {
    if (p) setState("more"); // الحالة الابتدائية "loading" أصلاً
    try {
      const r = await api<{ items: Post[]; nextPage: number | null }>("/feed/reels", { query: { page: p } });
      setItems((x) => (p ? [...x, ...r.items.filter((i) => !x.some((y) => y.id === i.id))] : r.items));
      setPage(r.nextPage); setState("ready");
    } catch (e) { setError(e); setState("error"); }
  }, []);
  useEffect(() => { load(0); }, [load]);
  // تعثّر التحميل بسبب الشبكة؟ يُعاد تلقائياً حين يعود الاتصال (من حيث توقف)
  const stalled = state === "error" && isTransientError(error);
  const hasItems = items.length > 0;
  useEffect(() => (stalled ? onReconnected(() => { if (hasItems && page != null) void load(page); else { setState("loading"); void load(0); } }) : undefined), [stalled, hasItems, page, load]);

  const flushView = useCallback((completed = false) => {
    const s = started.current;
    if (!s) return;
    started.current = null;
    api(`/posts/${s.id}/view`, { body: { watchMs: Math.min(Date.now() - s.at, 3_600_000), completed } }).catch(() => {});
  }, []);
  useEffect(() => {
    const cur = items[active];
    if (!focused || !cur) { flushView(); return; }
    started.current = { id: cur.postId ?? cur.id, at: Date.now() };
    return () => flushView();
  }, [active, focused, items, flushView]);

  // مرجع ثابت مطلوب لـ FlatList (لا يُسمح بتغيير onViewableItemsChanged بعد التركيب)
  const onViewable = useCallback(({ viewableItems }: { viewableItems: ListViewToken[] }) => { const v = viewableItems[0]; if (v?.index != null) setActive(v.index); }, []);

  const like = async (p: Post) => {
    const liked = !!p.viewer?.reaction;
    const upd = (x: Post): Post => (x.id === p.id ? { ...x, viewer: { ...x.viewer, reaction: liked ? null : "like" }, counts: { ...x.counts, likes: x.counts.likes + (liked ? -1 : 1) } } : x);
    setItems((xs) => xs.map(upd));
    try { await api(`/posts/${p.postId ?? p.id}/react`, liked ? { method: "DELETE" } : { body: { type: "like" } }); }
    catch (e) { setItems((xs) => xs.map((x) => (x.id === p.id ? p : x))); toast(errorText(e, t)); }
  };

  if (state === "loading") return <Screen><Loading /></Screen>;
  if (state === "error" && !items.length) return <Screen><ErrorState error={error} onRetry={() => load(0)} /></Screen>;
  if (!items.length) return <Screen><Empty icon="reels" title={t("feed.emptyDiscover")} /></Screen>;
  return (
    <View style={{ flex: 1, backgroundColor: "#000" }} onLayout={(e) => setH(e.nativeEvent.layout.height)}>
      <FlatList
        data={items}
        keyExtractor={(p) => p.id}
        pagingEnabled
        showsVerticalScrollIndicator={false}
        getItemLayout={(_, i) => ({ length: h, offset: h * i, index: i })}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={{ itemVisiblePercentThreshold: 80 }}
        onEndReached={() => { if (page != null && state === "ready") load(page); }}
        onEndReachedThreshold={2}
        windowSize={3}
        initialNumToRender={1}
        maxToRenderPerBatch={2}
        renderItem={({ item, index }) => {
          const m = item.media?.[0];
          const a = item.author ?? {};
          const liked = !!item.viewer?.reaction;
          return (
            <View style={{ height: h, justifyContent: "center" }}>
              {m && m.status === "ready" && Math.abs(index - active) <= 1
                ? <VideoBlock m={m} height={h} autoPlay={index === active && focused} loop contentFit="cover" />
                : <Txt variant="muted" style={{ textAlign: "center" }}>{t("feed.processing")}</Txt>}
              <View style={styles.overlay} pointerEvents="box-none">
                <View style={{ flex: 1, gap: S(1) }}>
                  <Pressable onPress={() => a.username && router.push(`/u/${a.username}`)} accessibilityRole="link">
                    <Row><Avatar uri={a.avatarUrl} name={a.displayName} size={36} /><Txt variant="bold">{a.displayName}</Txt></Row>
                  </Pressable>
                  {!!item.body && <Txt numberOfLines={3}>{item.body}</Txt>}
                </View>
                <View style={{ gap: S(2), alignItems: "center" }}>
                  <Pressable onPress={() => like(item)} accessibilityRole="button" accessibilityLabel={t("feed.like")} style={styles.side}><Icon name="heart" size={30} fill={liked} color={liked ? C.purple : C.text} /><Txt variant="small">{fmtNum(item.counts?.likes, locale)}</Txt></Pressable>
                  <Pressable onPress={() => router.push(`/post/${item.postId ?? item.id}`)} accessibilityRole="button" accessibilityLabel={t("feed.comment")} style={styles.side}><Icon name="comment" size={30} /><Txt variant="small">{fmtNum(item.counts?.comments, locale)}</Txt></Pressable>
                  <View style={styles.side} accessibilityLabel={t("feed.views")}><Icon name="eye" size={30} /><Txt variant="small">{fmtNum(item.counts?.views, locale)}</Txt></View>
                </View>
              </View>
            </View>
          );
        }}
      />
    </View>
  );
}
const styles = StyleSheet.create({
  overlay: { position: "absolute", bottom: S(2), start: S(2), end: S(2), flexDirection: "row", alignItems: "flex-end", gap: S(2) },
  side: { alignItems: "center", gap: 2, minWidth: 48, minHeight: 48 },
});
