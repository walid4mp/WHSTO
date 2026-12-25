import { useCallback, useEffect, useState } from "react";
import { FlatList, ScrollView, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { SavedMessages } from "../components/chat/Threads";
import { api, abs } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { useAsync } from "../lib/useAsync";
import { confirmAction } from "../lib/confirm";
import { ActionSheet, Button, Chip, Empty, ErrorState, Field, Header, IconButton, Loading, Row, Screen, Sheet, Txt, useToast, type SheetAction } from "../components/ui";
import { Appear, Pressy } from "../components/motion";
import { Icon } from "../components/Icon";
import type { Post } from "../components/Post";
import { C, R, S } from "../lib/theme";

type Collection = { id: string; name: string; count: number };
type List = { items: Post[]; cursor: string | null; state: "loading" | "ready" | "error" | "more"; error?: unknown };

/** المحفوظات: كل ما حفظه المستخدم، مع مجموعات لتنظيمه (نقل، إزالة، إنشاء مجموعة، حذفها) — كله من الخادم */
export default function Saved() {
  const { t } = useI18n();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const cell = (Math.min(width, 640) - 4) / 3;
  const cols = useAsync(() => api<{ items: Collection[] }>("/me/collections"), []);
  // المحفوظات قسمان: المنشورات والرسائل
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<"posts" | "messages">(params.tab === "messages" ? "messages" : "posts");
  const [col, setCol] = useState<string | null>(null);
  const [list, setList] = useState<List>({ items: [], cursor: null, state: "loading" });
  const [menuFor, setMenuFor] = useState<Post | null>(null);
  const [moveFor, setMoveFor] = useState<Post | null>(null);
  const [creating, setCreating] = useState<null | { forPost?: Post }>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (cursor: string | null) => {
    setList((x) => ({ ...x, state: cursor ? "more" : "loading", ...(cursor ? {} : { items: [] }) }));
    try {
      const r = await api<{ items: Post[]; nextCursor: string | null }>("/me/bookmarks", { query: { collectionId: col ?? undefined, cursor: cursor ?? undefined } });
      setList((x) => ({ items: cursor ? [...x.items, ...r.items.filter((i) => !x.items.some((y) => y.id === i.id))] : r.items, cursor: r.nextCursor, state: "ready" }));
    } catch (e) { setList((x) => ({ ...x, state: "error", error: e })); }
  }, [col]);
  useEffect(() => { void load(null); }, [load]);

  const collections = cols.data?.items ?? [];
  const current = collections.find((c) => c.id === col);
  const drop = (id: string) => setList((x) => ({ ...x, items: x.items.filter((i) => i.id !== id) }));

  const unsave = async (p: Post) => {
    try { await api(`/posts/${p.id}/bookmark`, { method: "DELETE" }); drop(p.id); toast(t("saved.removed")); void cols.reload(); }
    catch (e) { toast(errorText(e, t)); }
  };
  const moveTo = async (p: Post, target: Collection | null) => {
    try {
      await api(`/posts/${p.id}/bookmark`, { body: target ? { collectionId: target.id } : {} });
      toast(t("saved.moved", { name: target?.name ?? t("saved.noCollection") }));
      // داخل مجموعة: ما نُقل إلى غيرها يختفي من العرض الحالي
      if (col && target?.id !== col) drop(p.id);
      void cols.reload();
    } catch (e) { toast(errorText(e, t)); }
  };
  const create = async () => {
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    try {
      const r = await api<{ collection: Collection }>("/me/collections", { body: { name: n } });
      const forPost = creating?.forPost;
      setCreating(null); setName("");
      await cols.reload();
      if (forPost) await moveTo(forPost, { ...r.collection, count: 0 });
      else setCol(r.collection.id);
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const removeCollection = async () => {
    if (!current) return;
    if (!(await confirmAction(t("saved.deleteCollection"), t("saved.deleteConfirm"), t("common.delete"), t("common.cancel")))) return;
    try { await api(`/me/collections/${current.id}`, { method: "DELETE" }); setCol(null); void cols.reload(); }
    catch (e) { toast(errorText(e, t)); }
  };

  const itemActions: SheetAction[] = menuFor ? [
    { label: t("share.open"), icon: "eye", onPress: () => router.push(`/post/${menuFor.id}`) },
    { label: t("saved.moveTo"), icon: "layers", onPress: () => { const p = menuFor; setTimeout(() => setMoveFor(p), 0); } },
    { label: t("saved.remove"), icon: "bookmark", destructive: true, onPress: () => { void unsave(menuFor); } },
  ] : [];
  const moveActions: SheetAction[] = moveFor ? [
    { label: t("saved.noCollection"), icon: "inbox", onPress: () => { void moveTo(moveFor, null); } },
    ...collections.map((c) => ({ label: c.name, icon: "bookmark", onPress: () => { void moveTo(moveFor, c); } })),
    { label: t("saved.newCollection"), icon: "plus", onPress: () => { const p = moveFor; setTimeout(() => setCreating({ forPost: p }), 0); } },
  ] : [];

  return (
    <Screen>
      <Header title={t("saved.title")} onBack={() => router.back()} right={tab === "posts" && current ? <IconButton name="trash" label={t("saved.deleteCollection")} onPress={removeCollection} /> : undefined} />
      <Row gap={1} style={{ paddingHorizontal: S(2), paddingBottom: S(1) }}>
        <View testID="saved-tab-posts"><Chip label={t("tools.savedPosts")} active={tab === "posts"} onPress={() => setTab("posts")} /></View>
        <View testID="saved-tab-messages"><Chip label={t("tools.savedMessages")} active={tab === "messages"} onPress={() => setTab("messages")} /></View>
      </Row>
      {tab === "messages" ? <SavedMessages /> : <>
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: S(1), paddingHorizontal: S(2), paddingBottom: S(1.5) }}>
          <Chip label={t("saved.all")} active={col === null} onPress={() => setCol(null)} />
          {collections.map((c) => <Chip key={c.id} label={`${c.name} · ${c.count}`} active={col === c.id} onPress={() => setCol(c.id)} />)}
          <Chip label={t("saved.newCollection")} icon="plus" onPress={() => setCreating({})} />
        </ScrollView>
      </View>
      <FlatList
        data={list.items}
        keyExtractor={(x) => x.id}
        numColumns={3}
        columnWrapperStyle={{ gap: 2 }}
        contentContainerStyle={{ gap: 2, flexGrow: 1, paddingBottom: S(2) }}
        onRefresh={() => { void load(null); void cols.reload(); }}
        refreshing={false}
        onEndReachedThreshold={0.5}
        onEndReached={() => { if (list.cursor && list.state === "ready") void load(list.cursor); }}
        ListFooterComponent={list.state === "more" ? <View style={{ height: 64 }}><Loading label=" " /></View> : undefined}
        ListEmptyComponent={list.state === "loading" ? <Loading /> : list.state === "error" ? <ErrorState error={list.error} onRetry={() => load(null)} />
          : <Empty icon="bookmark" title={col ? t("saved.emptyCollection") : t("saved.empty")} sub={col ? undefined : t("saved.emptySub")} />}
        renderItem={({ item, index }) => {
          const m = item.media?.[0];
          const thumb = m?.urls?.poster ?? m?.urls?.sm ?? m?.urls?.md;
          return (
            <Appear index={index} kind="zoom">
              <Pressy onPress={() => router.push(`/post/${item.id}`)} onLongPress={() => setMenuFor(item)} delayLongPress={300} accessibilityRole="button" accessibilityLabel={item.body?.slice(0, 60) || t("share.sharedPost")} scaleTo={0.95}
                style={{ width: cell, height: cell, backgroundColor: C.surface, borderRadius: R.sm, overflow: "hidden", justifyContent: "center", padding: thumb ? 0 : S(1), borderWidth: thumb ? 0 : 1, borderColor: C.border }}>
                {thumb ? <Image source={{ uri: abs(thumb) }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : <Txt variant="small" numberOfLines={5}>{item.body || item.poll?.question || ""}</Txt>}
                {m?.kind === "video" && <View style={{ position: "absolute", top: 6, start: 6 }}><Icon name="reels" size={16} color="#fff" /></View>}
                <View style={{ position: "absolute", top: 2, end: 2 }}>
                  <IconButton name="more" size={18} color="#fff" label={t("postMenu.options")} onPress={() => setMenuFor(item)} />
                </View>
              </Pressy>
            </Appear>
          );
        }}
      />
      </>}
      <ActionSheet visible={!!menuFor} onClose={() => setMenuFor(null)} title={t("postMenu.options")} actions={itemActions} />
      <ActionSheet visible={!!moveFor} onClose={() => setMoveFor(null)} title={t("saved.moveTo")} actions={moveActions} />
      {creating && (
        <Sheet title={t("saved.newCollection")} onClose={() => { setCreating(null); setName(""); }}>
          <Field label={t("saved.name")} value={name} onChangeText={setName} maxLength={60} autoFocus onSubmitEditing={create} returnKeyType="done" />
          <Row gap={1}>
            <Button kind="ghost" title={t("common.cancel")} onPress={() => { setCreating(null); setName(""); }} style={{ flex: 1 }} />
            <Button title={t("common.create")} loading={busy} disabled={!name.trim() || busy} onPress={create} style={{ flex: 1 }} />
          </Row>
        </Sheet>
      )}
    </Screen>
  );
}
