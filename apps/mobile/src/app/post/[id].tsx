import { REPORT_REASONS } from "../../components/Safety";
import { useCallback, useEffect, useRef, useState } from "react";
import * as Clipboard from "expo-clipboard";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { useAsync } from "../../lib/useAsync";
import { confirmAction } from "../../lib/confirm";
import { fmtNum, timeAgo } from "@whsto/i18n";
import { PostCard, type Post } from "../../components/Post";
import { ActionSheet, Avatar, Button, ErrorState, Header, IconButton, Loading, Row, Screen, Sheet, Txt, useToast, type SheetAction } from "../../components/ui";
import { GiftPicker } from "../../components/Gifts";
import { MentionText, type Mention } from "../../components/comments/MentionText";
import { MentionComposer, type ComposerHandle } from "../../components/comments/MentionComposer";
import { Icon } from "../../components/Icon";
import { C, FONT, R, S } from "../../lib/theme";
import { useComposerInset } from "../../lib/keyboard";

type Author = { id: string; username: string; displayName: string; avatarUrl: string | null };
type Cm = { id: string; restricted?: boolean; parentId: string | null; body: string; createdAt: string; editedAt?: string | null; likeCount: number; replyCount?: number; liked: boolean; myReaction?: string | null; reactions?: { type: string; count: number }[]; mentions?: Mention[]; pinned?: boolean; author: Author };
type Page = { items: Cm[]; next: string | null; loading: boolean };
const REACTIONS: Record<string, string> = { like: "👍", love: "❤️", haha: "😂", wow: "😮", sad: "😢", angry: "😡", fire: "🔥", clap: "👏" };

/**
 * صفحة المنشور والتعليقات (وتُفتح منها تعليقات الريلز أيضاً، فالنظام واحد):
 * - ترتيب (الأكثر تفاعلاً / الأحدث)، تحميل تدريجي، والتعليق المثبت أعلى القائمة
 * - ردود متداخلة (الرد على رد يُجمع تحت التعليق الأصلي مع ذكر صاحبه)، تحميل الردود على دفعات
 * - تفاعلات بالرموز، إشارات @ مع اقتراحات، تعديل وحذف وإبلاغ ونسخ
 */
export default function PostPage() {
  const bottomInset = useComposerInset();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, locale, rtl } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const post = useAsync(() => api<{ post: Post }>(`/posts/${id}`), [id]);
  const [sort, setSort] = useState<"top" | "new">("top");
  const [page, setPage] = useState<Page & { pinned: Cm | null; error?: unknown }>({ items: [], next: null, loading: true, pinned: null });
  const [replies, setReplies] = useState<Record<string, Page>>({});
  const composer = useRef<ComposerHandle>(null);
  const [hasText, setHasText] = useState(false);
  const [replyTo, setReplyTo] = useState<Cm | null>(null);
  const [editing, setEditing] = useState<Cm | null>(null);
  const [menu, setMenu] = useState<{ c: Cm; mode: "main" | "report" | "react" } | null>(null);
  const [sending, setSending] = useState(false);
  const postAuthorId: string | undefined = post.data?.post.author?.id;
  const [edited, setEdited] = useState<{ id: string; allowComments: boolean } | null>(null);
  const commentsOff = (edited && edited.id === id ? edited.allowComments : post.data?.post.allowComments) === false;
  const canComment = !commentsOff || (!!user && postAuthorId === user.id);
  const isOwner = !!user && postAuthorId === user.id;

  // صندوق الهدايا داخل التعليقات: لصاحب المنشور إذا كان مبدعاً
  const [gifting, setGifting] = useState(false);
  const pp = post.data?.post, giftTo = user && pp?.giftable && pp.author?.id && pp.author.id !== user.id ? pp.author : null;

  const load = useCallback(async (cursor: string | null, s = sort) => {
    setPage((p) => ({ ...p, loading: true, error: undefined }));
    try {
      const r = await api<{ items: Cm[]; nextCursor: string | null; pinned?: Cm | null }>(`/posts/${id}/comments`, { query: { sort: s, cursor: cursor ?? undefined } });
      setPage((p) => ({ items: cursor ? [...p.items, ...r.items.filter((x) => !p.items.some((y) => y.id === x.id))] : r.items, next: r.nextCursor, loading: false, pinned: cursor ? p.pinned : r.pinned ?? null }));
    } catch (e) { setPage((p) => ({ ...p, loading: false, error: e })); }
  }, [id, sort]);
  useEffect(() => { void load(null, sort); }, [sort, id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** تطبيق تغيير على تعليق أينما كان (مثبت، رئيسي أو رد) */
  const patch = (cid: string, fn: (c: Cm) => Cm | null) => {
    setPage((p) => ({ ...p, pinned: p.pinned && p.pinned.id === cid ? fn(p.pinned) : p.pinned, items: p.items.map((x) => (x.id === cid ? fn(x) : x)).filter(Boolean) as Cm[] }));
    setReplies((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { ...v, items: v.items.map((x) => (x.id === cid ? fn(x) : x)).filter(Boolean) as Cm[] }])));
  };

  const loadReplies = async (c: Cm, more = false) => {
    const cur = replies[c.id];
    if (cur && !more) { setReplies((r) => { const n = { ...r }; delete n[c.id]; return n; }); return; }
    setReplies((r) => ({ ...r, [c.id]: { items: cur?.items ?? [], next: cur?.next ?? null, loading: true } }));
    try {
      const r = await api<{ items: Cm[]; nextCursor: string | null }>(`/posts/${id}/comments`, { query: { parentId: c.id, limit: "20", cursor: more ? cur?.next ?? undefined : undefined } });
      setReplies((x) => { const old = more ? x[c.id]?.items ?? [] : []; return { ...x, [c.id]: { items: [...old, ...r.items.filter((i) => !old.some((o) => o.id === i.id))], next: r.nextCursor, loading: false } }; });
    } catch (e) { setReplies((x) => { const n = { ...x }; delete n[c.id]; return n; }); toast(errorText(e, t)); }
  };

  const send = async () => {
    const body = composer.current?.get().trim() ?? "";
    if (!body || sending) return;
    setSending(true);
    try {
      if (editing) {
        const r = await api<{ comment: Cm }>(`/comments/${editing.id}`, { method: "PATCH", body: { body } });
        patch(editing.id, (c) => ({ ...c, ...r.comment }));
        setEditing(null); composer.current?.clear(); toast(t("postMenu.updated"));
        return;
      }
      const parentId = replyTo ? replyTo.parentId ?? replyTo.id : undefined;
      const r = await api<{ comment: Cm }>(`/posts/${id}/comments`, { body: { body, parentId } });
      if (parentId) {
        setReplies((x) => ({ ...x, [parentId]: { items: [...(x[parentId]?.items ?? []).filter((i) => i.id !== r.comment.id), r.comment], next: x[parentId]?.next ?? null, loading: false } }));
        patch(parentId, (c) => ({ ...c, replyCount: (c.replyCount ?? 0) + 1 }));
      } else {
        setPage((p) => ({ ...p, items: [r.comment, ...p.items.filter((i) => i.id !== r.comment.id)] }));
      }
      composer.current?.clear(); setReplyTo(null);
    } catch (e) { toast(errorText(e, t)); } finally { setSending(false); }
  };

  /** إعجاب أو تفاعل: نفس الرمز مرة ثانية يلغيه */
  const react = async (c: Cm, type = "like") => {
    const prev = c.myReaction ?? (c.liked ? "like" : null);
    const next = prev === type ? null : type;
    const bump = (list: Cm["reactions"] = []) => {
      const m = new Map(list.map((r) => [r.type, r.count]));
      if (prev) m.set(prev, Math.max(0, (m.get(prev) ?? 1) - 1));
      if (next) m.set(next, (m.get(next) ?? 0) + 1);
      return [...m].filter(([, n]) => n > 0).map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count).slice(0, 3);
    };
    patch(c.id, (x) => ({ ...x, liked: !!next, myReaction: next, likeCount: x.likeCount + (next ? 1 : 0) - (prev ? 1 : 0), reactions: bump(x.reactions) }));
    try { await api(`/comments/${c.id}/react`, next ? { body: { type: next } } : { method: "DELETE" }); }
    catch (e) { patch(c.id, (x) => ({ ...x, liked: c.liked, myReaction: c.myReaction, likeCount: c.likeCount, reactions: c.reactions })); toast(errorText(e, t)); }
  };

  const remove = async (c: Cm) => {
    if (!(await confirmAction(t("feed.deleteComment"), t("feed.deleteCommentConfirm"), t("common.delete"), t("common.cancel")))) return;
    try {
      await api(`/comments/${c.id}`, { method: "DELETE" });
      patch(c.id, () => null);
      if (c.parentId) patch(c.parentId, (p) => ({ ...p, replyCount: Math.max(0, (p.replyCount ?? 1) - 1) }));
      if (editing?.id === c.id) { setEditing(null); composer.current?.clear(); }
      toast(t("feed.deleted"));
    } catch (e) { toast(errorText(e, t)); }
  };

  const pin = async (c: Cm) => {
    const unpin = page.pinned?.id === c.id;
    try {
      await api(`/posts/${id}/pinned-comment`, { method: "PUT", body: { commentId: unpin ? null : c.id } });
      toast(t(unpin ? "cm.unpinnedToast" : "cm.pinnedToast"));
      void load(null);
    } catch (e) { toast(errorText(e, t)); }
  };

  const report = async (c: Cm, reason: string) => {
    try { await api("/reports", { body: { targetType: "comment", targetId: c.id, reason } }); toast(t("report.sent")); } catch (e) { toast(errorText(e, t)); }
  };

  const startReply = (c: Cm) => {
    setEditing(null); setReplyTo(c);
    // الرد على رد: يُذكر صاحبه حتى يصله إشعار ويُفهم السياق
    composer.current?.set(c.parentId && c.author.id !== user?.id ? `@${c.author.username} ` : "", true);
  };

  const approve = async (c: Cm) => {
    try { await api(`/comments/${c.id}/approve`, { method: "POST" }); patch(c.id, (x) => ({ ...x, restricted: false })); toast(t("safety.approved")); } catch (e) { toast(errorText(e, t)); }
  };
  const actionsFor = (c: Cm): SheetAction[] => {
    const mine = c.author.id === user?.id;
    const canDelete = mine || isOwner;
    return [
      ...(canComment ? [{ label: t("feed.reply"), icon: "comment", onPress: () => startReply(c) }] : []),
      { label: t("cm.react"), icon: "smile", onPress: () => setTimeout(() => setMenu({ c, mode: "react" }), 0) },
      { label: t("cm.copy"), icon: "copy", onPress: () => { void Clipboard.setStringAsync(c.body).then(() => toast(t("cm.copied"))); } },
      ...(isOwner && c.restricted ? [{ label: t("safety.approve"), icon: "check", onPress: () => { void approve(c); } }] : []),
      ...(isOwner && !c.parentId ? [{ label: page.pinned?.id === c.id ? t("cm.unpin") : t("cm.pin"), icon: "pin", onPress: () => pin(c) }] : []),
      ...(mine ? [{ label: t("postMenu.editComment"), icon: "edit", onPress: () => { setReplyTo(null); setEditing(c); composer.current?.set(c.body, true); } }] : []),
      ...(!mine ? [{ label: t("common.report"), icon: "flag", destructive: true, onPress: () => setTimeout(() => setMenu({ c, mode: "report" }), 0) }] : []),
      ...(canDelete ? [{ label: t("feed.deleteComment"), icon: "trash", destructive: true, onPress: () => remove(c) }] : []),
    ];
  };

  const renderComment = (c: Cm, opts: { pinned?: boolean } = {}) => {
    const isReply = !!c.parentId;
    const rs = replies[c.id];
    const mine = c.myReaction ?? (c.liked ? "like" : null);
    const total = (c.reactions ?? []).reduce((n, r) => n + r.count, 0) || c.likeCount;
    return (
      <View key={c.id} testID={opts.pinned ? "pinned-comment" : isReply ? "reply" : "comment"} style={{ gap: S(1) }}>
        <Row style={{ alignItems: "flex-start", marginStart: isReply ? S(5) : 0 }} gap={1.5}>
          <Pressable onPress={() => router.push(`/u/${c.author.username}`)} accessibilityRole="link" accessibilityLabel={c.author.displayName}><Avatar uri={c.author.avatarUrl} name={c.author.displayName} size={isReply ? 28 : 36} userId={c.author.id} /></Pressable>
          <View style={{ flex: 1, gap: 4 }}>
            <Pressable onLongPress={() => setMenu({ c, mode: "main" })} delayLongPress={350} accessibilityHint={t("feed.commentOptions")}
              style={{ backgroundColor: editing?.id === c.id ? C.purpleSoft : C.surface, borderRadius: R.md, padding: S(1.5), borderWidth: 1, borderColor: editing?.id === c.id ? C.purple : opts.pinned ? C.gold : C.border, gap: 2 }}>
              {opts.pinned && <Row gap={0.5}><Icon name="pin" size={12} color={C.gold} /><Txt variant="faint" style={{ color: C.gold }}>{t("cm.pinned")}</Txt></Row>}
              {c.restricted && <Row gap={0.5} testID="comment-restricted"><Icon name="shield" size={12} color={C.gold} /><Txt variant="faint" style={{ color: C.gold }}>{t("safety.restrictedBadge")}</Txt></Row>}
              <Row gap={0.5}><Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{c.author.displayName}</Txt>{c.author.id === postAuthorId && <Icon name="verified" size={12} color={C.violet} />}</Row>
              <MentionText body={c.body} mentions={c.mentions} rtl={rtl} />
            </Pressable>
            <Row gap={2} style={{ flexWrap: "wrap" }}>
              <Txt variant="faint">{timeAgo(c.createdAt, t)}{c.editedAt ? ` · ${t("postMenu.edited")}` : ""}</Txt>
              <Pressable testID="comment-like" onPress={() => react(c, mine && mine !== "like" ? mine : "like")} onLongPress={() => setMenu({ c, mode: "react" })} delayLongPress={300} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("feed.like")} accessibilityHint={t("cm.react")} accessibilityState={{ selected: !!mine }}>
                <Row gap={0.5}>
                  {mine && mine !== "like" ? <Txt style={{ fontSize: 14 }}>{REACTIONS[mine]}</Txt> : <Icon name="heart" size={14} fill={!!mine} color={mine ? C.violet : C.faint} />}
                  <Txt variant="faint" style={mine ? { color: C.violet } : undefined}>{mine && mine !== "like" ? t(`cm.reactions.${mine}`) : t("feed.like")}</Txt>
                </Row>
              </Pressable>
              {canComment && <Pressable testID="comment-reply" onPress={() => startReply(c)} hitSlop={8} accessibilityRole="button"><Txt variant="faint">{t("feed.reply")}</Txt></Pressable>}
              {total > 0 && (
                <Pressable onPress={() => setMenu({ c, mode: "react" })} accessibilityRole="button" accessibilityLabel={`${t("cm.react")} ${total}`}>
                  <Row testID="comment-reactions" gap={0.25}><Txt style={{ fontSize: 13 }}>{(c.reactions?.length ? c.reactions : [{ type: "like", count: total }]).map((r) => REACTIONS[r.type] ?? "👍").join("")}</Txt><Txt variant="faint">{fmtNum(total, locale)}</Txt></Row>
                </Pressable>
              )}
              <Pressable onPress={() => setMenu({ c, mode: "main" })} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("feed.commentOptions")}><Icon name="more" size={16} color={C.faint} /></Pressable>
            </Row>
            {!isReply && (c.replyCount ?? 0) > 0 && (
              <Pressable testID="view-replies" onPress={() => loadReplies(c)} hitSlop={6} accessibilityRole="button">
                <Txt style={{ color: C.violet, fontFamily: FONT.semibold, fontSize: 13 }}>{rs && !rs.loading ? t("feed.hideReplies") : rs?.loading && !rs.items.length ? t("common.loading") : t("feed.viewReplies", { n: fmtNum(c.replyCount ?? 0, locale) })}</Txt>
              </Pressable>
            )}
          </View>
        </Row>
        {rs?.items.map((r) => renderComment(r))}
        {rs?.next && (
          <Pressable onPress={() => loadReplies(c, true)} style={{ marginStart: S(8) }} accessibilityRole="button">
            <Txt style={{ color: C.violet, fontSize: 13 }}>{rs.loading ? t("common.loading") : t("cm.moreReplies")}</Txt>
          </Pressable>
        )}
      </View>
    );
  };

  const target = editing ?? replyTo;
  const header = (
    <View style={{ gap: S(1.5), marginBottom: S(1) }}>
      {post.data && <PostCard post={post.data.post} showPinned onRemoved={() => router.back()} onAuthorHidden={() => router.back()} onEdited={(np) => setEdited({ id, allowComments: np.allowComments !== false })} />}
      <Row gap={1} testID="comment-sort">
        {(["top", "new"] as const).map((k) => (
          <Pressable key={k} testID={`sort-${k}`} onPress={() => setSort(k)} accessibilityRole="button" accessibilityState={{ selected: sort === k }}
            style={{ paddingHorizontal: S(1.5), paddingVertical: S(0.75), borderRadius: R.pill, backgroundColor: sort === k ? C.purple : C.surface2 }}>
            <Txt variant="small" style={{ color: sort === k ? "#fff" : C.muted }}>{t(k === "top" ? "cm.sortTop" : "cm.sortNew")}</Txt>
          </Pressable>
        ))}
      </Row>
      {page.pinned && renderComment(page.pinned, { pinned: true })}
    </View>
  );
  return (
    <Screen>
      <Header title={t("feed.comments")} onBack={() => router.back()} />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        {post.loading && !post.data ? <Loading /> : post.error ? <ErrorState error={post.error} onRetry={post.reload} /> : (
          <FlatList
            data={page.items}
            keyExtractor={(c) => c.id}
            contentContainerStyle={{ padding: S(2), gap: S(2) }}
            ListHeaderComponent={header}
            ListEmptyComponent={page.loading ? <Loading /> : page.error ? <ErrorState error={page.error} onRetry={() => load(null)} /> : page.pinned ? undefined : <Txt variant="muted" style={{ textAlign: "center", padding: S(2) }}>{t("feed.noComments")}</Txt>}
            ListFooterComponent={page.next ? (
              <Pressable testID="comments-more" onPress={() => !page.loading && load(page.next)} accessibilityRole="button" style={{ alignItems: "center", padding: S(1.5) }}>
                <Txt style={{ color: C.violet }}>{page.loading ? t("common.loading") : t("cm.loadMore")}</Txt>
              </Pressable>
            ) : undefined}
            onEndReached={() => { if (page.next && !page.loading) void load(page.next); }}
            onEndReachedThreshold={0.4}
            renderItem={({ item }) => renderComment(item)}
            keyboardShouldPersistTaps="handled"
          />
        )}
        {commentsOff && (
          <Row style={{ paddingHorizontal: S(2), paddingVertical: S(1.25), borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.bgElevated }} accessibilityRole="text" accessibilityLiveRegion="polite">
            <Icon name="lock" size={16} color={C.muted} />
            <Txt variant="muted" style={{ flex: 1 }}>{t("postMenu.commentsOff")}</Txt>
          </Row>
        )}
        {(canComment || editing) && target && (
          <Row style={{ paddingHorizontal: S(2), paddingTop: S(1) }}>
            <Icon name={editing ? "edit" : "comment"} size={16} color={C.violet} />
            <Txt variant="muted" style={{ flex: 1 }} numberOfLines={1}>{editing ? t("postMenu.editComment") : t("feed.replyingTo", { name: target.author.displayName })}</Txt>
            <IconButton name="x" size={16} label={t("common.cancel")} onPress={() => { if (editing) composer.current?.clear(); setEditing(null); setReplyTo(null); }} />
          </Row>
        )}
        {(canComment || editing) ? <Row style={{ padding: S(1), paddingBottom: S(1) + bottomInset, borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.bgElevated }}>
          <MentionComposer ref={composer} testID="comment-input" onChange={(v) => setHasText(!!v.trim())} placeholder={t("feed.writeComment")} maxLength={2000} accessibilityLabel={t("feed.writeComment")} />
          {giftTo && !editing && <IconButton testID="comment-gift" name="gift" label={t("gifts.send")} color={C.gold} onPress={() => setGifting(true)} />}
          {editing
            ? <Button small title={t("common.save")} loading={sending} disabled={!hasText || sending} onPress={send} />
            : <IconButton testID="comment-send" name="send" label={t("common.send")} color={hasText && !sending ? C.violet : C.faint} onPress={send} disabled={!hasText || sending} />}
        </Row> : <View style={{ height: bottomInset }} />}
      </KeyboardAvoidingView>
      {gifting && giftTo && <GiftPicker receiverId={giftTo.id} receiverName={giftTo.displayName} postId={id} onClose={() => setGifting(false)} />}
      <ActionSheet visible={menu?.mode === "main"} onClose={() => setMenu(null)} title={t("feed.commentOptions")} actions={menu ? actionsFor(menu.c) : []} />
      <ActionSheet visible={menu?.mode === "report"} onClose={() => setMenu(null)} title={t("report.title")} actions={menu ? REPORT_REASONS.map((r) => ({ label: t(`report.reasons.${r}`), onPress: () => report(menu.c, r) })) : []} />
      {menu?.mode === "react" && (
        <Sheet title={t("cm.react")} onClose={() => setMenu(null)}>
          <Row testID="reaction-picker" style={{ flexWrap: "wrap", justifyContent: "center" }} gap={1}>
            {Object.entries(REACTIONS).map(([k, e]) => {
              const on = (menu.c.myReaction ?? (menu.c.liked ? "like" : null)) === k;
              return (
                <Pressable key={k} testID={`react-${k}`} onPress={() => { const c = menu.c; setMenu(null); void react(c, k); }} accessibilityRole="button" accessibilityLabel={t(`cm.reactions.${k}`)} accessibilityState={{ selected: on }}
                  style={{ width: 64, alignItems: "center", paddingVertical: S(1), borderRadius: R.md, backgroundColor: on ? C.purpleSoft : undefined }}>
                  <Txt style={{ fontSize: 30 }}>{e}</Txt>
                  <Txt variant="faint" numberOfLines={1}>{t(`cm.reactions.${k}`)}</Txt>
                </Pressable>
              );
            })}
          </Row>
        </Sheet>
      )}
    </Screen>
  );
}
