import { useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { useAsync } from "../../lib/useAsync";
import { confirmAction } from "../../lib/confirm";
import { fmtNum, timeAgo } from "@whsto/i18n";
import { PostCard, type Post } from "../../components/Post";
import { ActionSheet, Avatar, Button, ErrorState, Header, IconButton, Loading, Row, Screen, Txt, useToast, type SheetAction } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { C, FONT, R, S } from "../../lib/theme";

type Author = { id: string; username: string; displayName: string; avatarUrl: string | null };
type Cm = { id: string; parentId: string | null; body: string; createdAt: string; editedAt?: string | null; likeCount: number; replyCount?: number; liked: boolean; author: Author };
const REPORT_REASONS = ["spam", "harassment", "hate", "violence", "nudity", "misinformation", "scam", "other"] as const;

/**
 * صفحة المنشور والتعليقات:
 * - التعليقات الرئيسية من الخادم، والردود تُجلب عند الطلب (GET ?parentId=)
 * - تعديل التعليق لصاحبه فقط، والحذف لصاحبه أو لصاحب المنشور (نفس صلاحيات الخادم)، والإبلاغ للآخرين
 */
export default function PostPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, locale, rtl } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const post = useAsync(() => api<{ post: Post }>(`/posts/${id}`), [id]);
  const comments = useAsync(() => api<{ items: Cm[] }>(`/posts/${id}/comments`), [id]);
  const [replies, setReplies] = useState<Record<string, Cm[] | "loading">>({});
  const [text, setText] = useState("");
  const [replyTo, setReplyTo] = useState<Cm | null>(null);
  const [editing, setEditing] = useState<Cm | null>(null);
  const [menu, setMenu] = useState<{ c: Cm; mode: "main" | "report" } | null>(null);
  const [sending, setSending] = useState(false);
  const postAuthorId: string | undefined = post.data?.post.author?.id;
  // ما حفظه صاحب المنشور من «تعديل المنشور» يسري فوراً دون إعادة تحميل الصفحة
  const [edited, setEdited] = useState<{ id: string; allowComments: boolean } | null>(null);
  const commentsOff = (edited && edited.id === id ? edited.allowComments : post.data?.post.allowComments) === false;
  const canComment = !commentsOff || (!!user && postAuthorId === user.id);

  /** تطبيق تغيير على تعليق أينما كان (رئيسي أو رد) */
  const patch = (cid: string, fn: (c: Cm) => Cm | null) => {
    comments.setData((d) => (d ? { items: d.items.map((x) => (x.id === cid ? fn(x) : x)).filter(Boolean) as Cm[] } : d));
    setReplies((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === "loading" ? v : (v.map((x) => (x.id === cid ? fn(x) : x)).filter(Boolean) as Cm[])])));
  };

  const loadReplies = async (c: Cm) => {
    if (Array.isArray(replies[c.id])) { setReplies((r) => { const n = { ...r }; delete n[c.id]; return n; }); return; }
    setReplies((r) => ({ ...r, [c.id]: "loading" }));
    try {
      const r = await api<{ items: Cm[] }>(`/posts/${id}/comments`, { query: { parentId: c.id, limit: "50" } });
      setReplies((x) => ({ ...x, [c.id]: r.items }));
    } catch (e) { setReplies((x) => { const n = { ...x }; delete n[c.id]; return n; }); toast(errorText(e, t)); }
  };

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setSending(true);
    try {
      if (editing) {
        const r = await api<{ comment: Cm }>(`/comments/${editing.id}`, { method: "PATCH", body: { body } });
        patch(editing.id, (c) => ({ ...c, body: r.comment.body, editedAt: r.comment.editedAt ?? new Date().toISOString() }));
        setEditing(null); setText(""); toast(t("postMenu.updated"));
        return;
      }
      const parentId = replyTo ? replyTo.parentId ?? replyTo.id : undefined;
      const r = await api<{ comment: Cm }>(`/posts/${id}/comments`, { body: { body, parentId } });
      if (parentId) {
        setReplies((x) => ({ ...x, [parentId]: [...(Array.isArray(x[parentId]) ? (x[parentId] as Cm[]) : []), r.comment] }));
        patch(parentId, (c) => ({ ...c, replyCount: (c.replyCount ?? 0) + 1 }));
      } else {
        comments.setData((d) => ({ items: [r.comment, ...(d?.items ?? [])] }));
      }
      setText(""); setReplyTo(null);
    } catch (e) { toast(errorText(e, t)); } finally { setSending(false); }
  };

  const like = async (c: Cm) => {
    patch(c.id, (x) => ({ ...x, liked: !c.liked, likeCount: x.likeCount + (c.liked ? -1 : 1) }));
    try { await api(`/comments/${c.id}/react`, c.liked ? { method: "DELETE" } : { body: { type: "like" } }); }
    catch (e) { patch(c.id, (x) => ({ ...x, liked: c.liked, likeCount: c.likeCount })); toast(errorText(e, t)); }
  };

  const remove = async (c: Cm) => {
    if (!(await confirmAction(t("feed.deleteComment"), t("feed.deleteCommentConfirm"), t("common.delete"), t("common.cancel")))) return;
    try {
      await api(`/comments/${c.id}`, { method: "DELETE" });
      patch(c.id, () => null);
      if (c.parentId) patch(c.parentId, (p) => ({ ...p, replyCount: Math.max(0, (p.replyCount ?? 1) - 1) }));
      if (editing?.id === c.id) { setEditing(null); setText(""); }
      toast(t("feed.deleted"));
    } catch (e) { toast(errorText(e, t)); }
  };

  const report = async (c: Cm, reason: string) => {
    try { await api("/reports", { body: { targetType: "comment", targetId: c.id, reason } }); toast(t("report.sent")); } catch (e) { toast(errorText(e, t)); }
  };

  const actionsFor = (c: Cm): SheetAction[] => {
    const mine = c.author.id === user?.id;
    const canDelete = mine || postAuthorId === user?.id;
    return [
      ...(mine ? [{ label: t("postMenu.editComment"), icon: "edit", onPress: () => { setReplyTo(null); setEditing(c); setText(c.body); } }] : []),
      ...(canComment ? [{ label: t("feed.reply"), icon: "comment", onPress: () => { setEditing(null); setReplyTo(c); } }] : []),
      ...(!mine ? [{ label: t("common.report"), icon: "flag", destructive: true, onPress: () => setTimeout(() => setMenu({ c, mode: "report" }), 0) }] : []),
      ...(canDelete ? [{ label: t("feed.deleteComment"), icon: "trash", destructive: true, onPress: () => remove(c) }] : []),
    ];
  };

  const renderComment = (c: Cm) => {
    const isReply = !!c.parentId;
    const rs = replies[c.id];
    return (
      <View key={c.id} style={{ gap: S(1) }}>
        <Row style={{ alignItems: "flex-start", marginStart: isReply ? S(5) : 0 }} gap={1.5}>
          <Pressable onPress={() => router.push(`/u/${c.author.username}`)} accessibilityRole="link" accessibilityLabel={c.author.displayName}><Avatar uri={c.author.avatarUrl} name={c.author.displayName} size={isReply ? 28 : 36} /></Pressable>
          <View style={{ flex: 1, gap: 4 }}>
            <Pressable onLongPress={() => setMenu({ c, mode: "main" })} delayLongPress={350} accessibilityHint={t("feed.commentOptions")}
              style={{ backgroundColor: editing?.id === c.id ? C.purpleSoft : C.surface, borderRadius: R.md, padding: S(1.5), borderWidth: 1, borderColor: editing?.id === c.id ? C.purple : C.border }}>
              <Txt variant="bold">{c.author.displayName}</Txt>
              <Txt>{c.body}</Txt>
            </Pressable>
            <Row gap={2} style={{ flexWrap: "wrap" }}>
              <Txt variant="faint">{timeAgo(c.createdAt, t)}{c.editedAt ? ` · ${t("postMenu.edited")}` : ""}</Txt>
              <Pressable onPress={() => like(c)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("feed.like")} accessibilityState={{ selected: c.liked }}><Row gap={0.5}><Icon name="heart" size={14} fill={c.liked} color={c.liked ? C.violet : C.faint} /><Txt variant="faint">{fmtNum(c.likeCount, locale)}</Txt></Row></Pressable>
              {canComment && <Pressable onPress={() => { setEditing(null); setReplyTo(c); }} hitSlop={8} accessibilityRole="button"><Txt variant="faint">{t("feed.reply")}</Txt></Pressable>}
              <Pressable onPress={() => setMenu({ c, mode: "main" })} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("feed.commentOptions")}><Icon name="more" size={16} color={C.faint} /></Pressable>
            </Row>
            {!isReply && (c.replyCount ?? 0) > 0 && (
              <Pressable onPress={() => loadReplies(c)} hitSlop={6} accessibilityRole="button">
                <Txt style={{ color: C.violet, fontFamily: FONT.semibold, fontSize: 13 }}>{Array.isArray(rs) ? t("feed.hideReplies") : rs === "loading" ? t("common.loading") : t("feed.viewReplies", { n: fmtNum(c.replyCount ?? 0, locale) })}</Txt>
              </Pressable>
            )}
          </View>
        </Row>
        {Array.isArray(rs) && rs.map(renderComment)}
      </View>
    );
  };

  const target = editing ?? replyTo;
  return (
    <Screen>
      <Header title={t("feed.comments")} onBack={() => router.back()} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        {post.loading && !post.data ? <Loading /> : post.error ? <ErrorState error={post.error} onRetry={post.reload} /> : (
          <FlatList
            data={comments.data?.items ?? []}
            keyExtractor={(c) => c.id}
            contentContainerStyle={{ padding: S(2), gap: S(2) }}
            ListHeaderComponent={post.data ? <View style={{ marginBottom: S(1) }}><PostCard post={post.data.post} showPinned onRemoved={() => router.back()} onAuthorHidden={() => router.back()} onEdited={(np) => setEdited({ id, allowComments: np.allowComments !== false })} /></View> : undefined}
            ListEmptyComponent={comments.loading ? <Loading /> : comments.error ? <ErrorState error={comments.error} onRetry={comments.reload} /> : <Txt variant="muted" style={{ textAlign: "center", padding: S(2) }}>{t("feed.noComments")}</Txt>}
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
            <IconButton name="x" size={16} label={t("common.cancel")} onPress={() => { if (editing) setText(""); setEditing(null); setReplyTo(null); }} />
          </Row>
        )}
        {(canComment || editing) && <Row style={{ padding: S(1), borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.bgElevated }}>
          <TextInput value={text} onChangeText={setText} placeholder={t("feed.writeComment")} placeholderTextColor={C.faint} multiline maxLength={2000} accessibilityLabel={t("feed.writeComment")}
            style={{ flex: 1, minWidth: 0, minHeight: 44, maxHeight: 120, color: C.text, fontSize: 16, fontFamily: FONT.regular, backgroundColor: C.surface2, borderRadius: R.lg, paddingHorizontal: S(2), paddingVertical: S(1.25), textAlign: rtl ? "right" : "left" }} />
          {editing
            ? <Button small title={t("common.save")} loading={sending} disabled={!text.trim() || sending} onPress={send} />
            : <IconButton name="send" label={t("common.send")} color={text.trim() && !sending ? C.violet : C.faint} onPress={send} disabled={!text.trim() || sending} />}
        </Row>}
      </KeyboardAvoidingView>
      <ActionSheet visible={menu?.mode === "main"} onClose={() => setMenu(null)} title={t("feed.commentOptions")} actions={menu ? actionsFor(menu.c) : []} />
      <ActionSheet visible={menu?.mode === "report"} onClose={() => setMenu(null)} title={t("report.title")} actions={menu ? REPORT_REASONS.map((r) => ({ label: t(`report.reasons.${r}`), onPress: () => report(menu.c, r) })) : []} />
    </Screen>
  );
}
