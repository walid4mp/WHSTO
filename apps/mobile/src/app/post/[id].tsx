import { useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { useAsync } from "../../lib/useAsync";
import { fmtNum, timeAgo } from "@whsto/i18n";
import { PostCard, type Post } from "../../components/Post";
import { Avatar, ErrorState, Header, IconButton, Loading, Row, Screen, Txt, useToast } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { C, R, S } from "../../lib/theme";

type Cm = { id: string; parentId: string | null; body: string; createdAt: string; likeCount: number; liked: boolean; author: { id: string; username: string; displayName: string; avatarUrl: string | null } };

export default function PostPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, locale, rtl } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const post = useAsync(() => api<{ post: Post }>(`/posts/${id}`), [id]);
  const comments = useAsync(() => api<{ items: Cm[] }>(`/posts/${id}/comments`), [id]);
  const [text, setText] = useState("");
  const [replyTo, setReplyTo] = useState<Cm | null>(null);
  const [sending, setSending] = useState(false);
  const send = async () => {
    if (!text.trim()) return;
    setSending(true);
    try {
      const r = await api<{ comment: Cm }>(`/posts/${id}/comments`, { body: { body: text.trim(), parentId: replyTo?.parentId ?? replyTo?.id } });
      comments.setData((d) => ({ items: [...(d?.items ?? []), r.comment] }));
      setText(""); setReplyTo(null);
    } catch (e) { toast(errorText(e, t)); } finally { setSending(false); }
  };
  const like = async (c: Cm) => {
    try {
      await api(`/comments/${c.id}/react`, c.liked ? { method: "DELETE" } : { body: { type: "like" } });
      comments.setData((d) => ({ items: d!.items.map((x) => (x.id === c.id ? { ...x, liked: !c.liked, likeCount: x.likeCount + (c.liked ? -1 : 1) } : x)) }));
    } catch (e) { toast(errorText(e, t)); }
  };
  const del = async (c: Cm) => { try { await api(`/comments/${c.id}`, { method: "DELETE" }); comments.setData((d) => ({ items: d!.items.filter((x) => x.id !== c.id) })); } catch (e) { toast(errorText(e, t)); } };

  const list = comments.data?.items ?? [];
  const ordered = [...list.filter((c) => !c.parentId), ...[]].flatMap((c) => [c, ...list.filter((r) => r.parentId === c.id)]);
  return (
    <Screen>
      <Header title={t("feed.comments")} onBack={() => router.back()} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        {post.loading && !post.data ? <Loading /> : post.error ? <ErrorState error={post.error} onRetry={post.reload} /> : (
          <FlatList
            data={ordered}
            keyExtractor={(c) => c.id}
            contentContainerStyle={{ padding: S(2), gap: S(1.5) }}
            ListHeaderComponent={post.data ? <View style={{ marginBottom: S(1) }}><PostCard post={post.data.post} onRemoved={() => router.back()} /></View> : undefined}
            ListEmptyComponent={comments.loading ? <Loading /> : comments.error ? <ErrorState error={comments.error} onRetry={comments.reload} /> : <Txt variant="muted" style={{ textAlign: "center", padding: S(2) }}>{t("feed.noComments")}</Txt>}
            renderItem={({ item: c }) => (
              <Row style={{ alignItems: "flex-start", marginStart: c.parentId ? S(5) : 0 }} gap={1.5}>
                <Pressable onPress={() => router.push(`/u/${c.author.username}`)}><Avatar uri={c.author.avatarUrl} name={c.author.displayName} size={c.parentId ? 28 : 36} /></Pressable>
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={{ backgroundColor: C.surface, borderRadius: R.md, padding: S(1.5) }}>
                    <Txt variant="bold">{c.author.displayName}</Txt>
                    <Txt>{c.body}</Txt>
                  </View>
                  <Row gap={2}>
                    <Txt variant="faint">{timeAgo(c.createdAt, t)}</Txt>
                    <Pressable onPress={() => like(c)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("feed.like")}><Row gap={0.5}><Icon name="heart" size={14} fill={c.liked} color={c.liked ? C.purple : C.faint} /><Txt variant="faint">{fmtNum(c.likeCount, locale)}</Txt></Row></Pressable>
                    <Pressable onPress={() => setReplyTo(c)} hitSlop={8} accessibilityRole="button"><Txt variant="faint">{t("feed.reply")}</Txt></Pressable>
                    {c.author.id === user?.id && <Pressable onPress={() => del(c)} hitSlop={8} accessibilityRole="button"><Txt variant="faint" style={{ color: C.danger }}>{t("common.delete")}</Txt></Pressable>}
                  </Row>
                </View>
              </Row>
            )}
          />
        )}
        {replyTo && <Row style={{ paddingHorizontal: S(2), paddingTop: S(1) }}><Txt variant="muted" style={{ flex: 1 }} numberOfLines={1}>↩ {replyTo.author.displayName}</Txt><IconButton name="x" size={16} label={t("common.cancel")} onPress={() => setReplyTo(null)} /></Row>}
        <Row style={{ padding: S(1), borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.surface }}>
          <TextInput value={text} onChangeText={setText} placeholder={t("feed.writeComment")} placeholderTextColor={C.faint} multiline maxLength={2000} accessibilityLabel={t("feed.writeComment")}
            style={{ flex: 1, minHeight: 44, maxHeight: 120, color: C.text, fontSize: 16, backgroundColor: C.surface2, borderRadius: R.lg, paddingHorizontal: S(2), paddingVertical: S(1.25), textAlign: rtl ? "right" : "left" }} />
          <IconButton name="send" label={t("common.send")} color={text.trim() && !sending ? C.purple : C.faint} onPress={send} />
        </Row>
      </KeyboardAvoidingView>
    </Screen>
  );
}
