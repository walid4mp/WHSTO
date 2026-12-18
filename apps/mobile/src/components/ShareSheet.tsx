import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Share, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { useAsync } from "../lib/useAsync";
import { WEB_URL } from "../lib/config";
import { haptic } from "../lib/motion";
import { uuid } from "../lib/uuid";
import { convName, type Conv } from "../lib/chat";
import { Avatar, Button, Field, Loading, Row, Sheet, Txt, Verified, useToast } from "./ui";
import { Icon } from "./Icon";
import { Pressy } from "./motion";
import type { UserLite } from "./UserSearch";
import { C, FONT, R, S } from "../lib/theme";

type Target = { key: string; kind: "conv" | "user"; id: string; name: string; avatar: string | null; sub: string; verifiedType?: string | null };
type SendResult = { userId?: string; conversationId?: string; ok: boolean; error?: string };
const MAX = 20;

/** يُخفي القيمة حتى يتوقف المستخدم عن الكتابة (لا طلب بحث مع كل حرف) */
function useDebounced<T>(v: T, ms: number) {
  const [d, setD] = useState(v);
  useEffect(() => { const h = setTimeout(() => setD(v), ms); return () => clearTimeout(h); }, [v, ms]);
  return d;
}

/**
 * مشاركة منشور داخل WHSTO: اختيار عدة أصدقاء أو مجموعات، بحث، تعليق اختياري، ثم إرسال واحد.
 * الخادم يتحقق من حق المرسل في رؤية المنشور ومن الحظر لكل مستلم، ومفتاح العملية يمنع التكرار عند إعادة المحاولة.
 */
export function ShareSheet({ postId, storyId, onClose, onShared }: { postId?: string; storyId?: string; onClose: () => void; onShared?: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim(), 300);
  const convs = useAsync(() => api<{ items: Conv[] }>("/conversations", { query: { filter: "inbox" } }), []);
  const people = useAsync(() => (dq.length >= 2 ? api<{ items: UserLite[] }>("/search/users", { query: { q: dq } }) : Promise.resolve({ items: [] as UserLite[] })), [dq]);
  const [sel, setSel] = useState<Target[]>([]);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  // مفتاح واحد لكل نافذة مشاركة: إعادة الإرسال بعد خطأ شبكة لا تكرر الرسالة عند من وصلته
  const clientKey = useMemo(() => uuid().replace(/-/g, "").slice(0, 24), []);
  const link = `${WEB_URL}/post/${postId}`;
  // القصة تُرسل داخل المحادثات فقط (لا رابط عام لها)، والخادم يتحقق من سماح صاحبها بالمشاركة
  const sendPath = storyId ? `/stories/${storyId}/send` : `/posts/${postId}/send`;

  const convTargets = useMemo<Target[]>(() => (convs.data?.items ?? []).map((c) => {
    // محادثة «love» ثنائية مثل المباشرة (الطرف الآخر)، والمجموعة وحدها تُعرض كمجموعة
    const group = c.type === "group";
    const other = c.members[0];
    return { key: `c:${c.id}`, kind: "conv", id: c.id, name: convName(c), avatar: c.avatarUrl ?? (group ? null : other?.avatarUrl ?? null),
      sub: group ? `${t("share.group")} · ${c.members.length + 1}` : other ? `@${other.username}` : "", verifiedType: group ? null : (other as { verifiedType?: string | null } | undefined)?.verifiedType };
  }), [convs.data, t]);
  // شخص لديه محادثة مباشرة معك يُختار عبر محادثته (لا يظهر مرتين)
  const directByUser = useMemo(() => new Map((convs.data?.items ?? []).filter((c) => c.type === "direct" && c.members[0]).map((c) => [c.members[0].id, `c:${c.id}`])), [convs.data]);
  const needle = q.trim().toLowerCase();
  const shownConvs = needle ? convTargets.filter((c) => c.name.toLowerCase().includes(needle) || c.sub.toLowerCase().includes(needle)) : convTargets;
  const shownPeople: Target[] = (dq.length >= 2 ? people.data?.items ?? [] : []).filter((u) => !directByUser.has(u.id))
    .map((u) => ({ key: `u:${u.id}`, kind: "user", id: u.id, name: u.displayName, avatar: u.avatarUrl, sub: `@${u.username}`, verifiedType: u.verifiedType }));

  const isSel = (k: string) => sel.some((x) => x.key === k);
  const toggle = (x: Target) => {
    haptic.select();
    if (isSel(x.key)) { setSel((s) => s.filter((y) => y.key !== x.key)); return; }
    if (sel.length >= MAX) { toast(t("share.max")); return; }
    setSel((s) => [...s, x]);
  };

  const send = async () => {
    if (!sel.length || busy) return;
    setBusy(true);
    try {
      const r = await api<{ sent: number; results: SendResult[] }>(sendPath, {
        body: { userIds: sel.filter((x) => x.kind === "user").map((x) => x.id), conversationIds: sel.filter((x) => x.kind === "conv").map((x) => x.id), body: comment.trim() || undefined, clientKey },
      });
      const failed = sel.filter((x) => r.results.some((res) => !res.ok && (x.kind === "user" ? res.userId === x.id : res.conversationId === x.id)));
      if (!failed.length) { haptic.success(); toast(t("share.sent", { n: r.sent })); onShared?.(); onClose(); return; }
      const names = failed.map((x) => x.name).join("، ");
      toast(r.sent ? t("share.partial", { ok: r.sent, n: sel.length, names }) : t("share.failed", { names }));
      if (r.sent) onShared?.();
      // تبقى المحادثات التي فشل الإرسال إليها محددة لتعيد المحاولة أو تلغيها
      setSel(failed);
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const other = async () => {
    try { const r = await Share.share({ message: link }); if (r.action === Share.sharedAction) { api(`/posts/${postId}/share`, { method: "POST" }).catch(() => {}); onShared?.(); } } catch { /* أُلغيت */ }
  };
  const copy = async () => { await Clipboard.setStringAsync(link); toast(t("postMenu.linkCopied")); };

  const row = (x: Target) => {
    const on = isSel(x.key);
    return (
      <Pressy key={x.key} onPress={() => toggle(x)} accessibilityRole="checkbox" aria-checked={on} accessibilityLabel={x.name} scaleTo={0.98}
        style={{ flexDirection: "row", alignItems: "center", gap: S(1.5), paddingVertical: S(1), paddingHorizontal: S(0.5), borderRadius: R.md, backgroundColor: on ? C.purple + "22" : "transparent" }}>
        <Avatar uri={x.avatar} name={x.name} size={44} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Row gap={0.5}><Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{x.name}</Txt><Verified type={x.verifiedType} size={14} /></Row>
          {!!x.sub && <Txt variant="faint" numberOfLines={1}>{x.sub}</Txt>}
        </View>
        <View style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: on ? C.purple : C.borderStrong, backgroundColor: on ? C.purple : "transparent", alignItems: "center", justifyContent: "center" }}>
          {on && <Icon name="check" size={16} color="#fff" />}
        </View>
      </Pressy>
    );
  };

  return (
    <Sheet title={t("share.title")} onClose={onClose} scroll={false}>
      <Field icon="search" placeholder={t("share.search")} value={q} onChangeText={setQ} autoCapitalize="none" autoCorrect={false} accessibilityLabel={t("share.search")} />
      {sel.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: S(1) }} keyboardShouldPersistTaps="handled">
          {sel.map((x) => (
            <Pressable key={x.key} onPress={() => toggle(x)} accessibilityRole="button" accessibilityLabel={`${t("common.delete")} ${x.name}`}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingStart: 4, paddingEnd: S(1), height: 36, borderRadius: R.pill, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.purple }}>
              <Avatar uri={x.avatar} name={x.name} size={26} />
              <Txt variant="small" numberOfLines={1} style={{ maxWidth: 110 }}>{x.name}</Txt>
              <Icon name="x" size={14} color={C.muted} />
            </Pressable>
          ))}
        </ScrollView>
      )}
      <ScrollView style={{ flexShrink: 1, minHeight: 140 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: S(1) }}>
        {convs.loading && !convs.data ? <Loading /> : (
          <>
            {shownConvs.length > 0 && <Txt variant="label" style={{ marginVertical: S(0.5) }}>{t("share.recent")}</Txt>}
            {shownConvs.map(row)}
            {shownPeople.length > 0 && <Txt variant="label" style={{ marginTop: S(1.5), marginBottom: S(0.5) }}>{t("share.people")}</Txt>}
            {shownPeople.map(row)}
            {people.loading && dq.length >= 2 && <Loading label=" " />}
            {!shownConvs.length && !shownPeople.length && !(people.loading && dq.length >= 2) && (
              <Txt variant="muted" style={{ textAlign: "center", paddingVertical: S(3) }}>{needle ? t("explore.noResults") : t("share.empty")}</Txt>
            )}
          </>
        )}
      </ScrollView>
      {sel.length > 0 && <Field placeholder={t("share.comment")} value={comment} onChangeText={setComment} maxLength={1000} accessibilityLabel={t("share.comment")} />}
      <Button title={t("share.send", { n: sel.length })} icon="send" onPress={send} loading={busy} disabled={!sel.length || busy} />
      {!storyId && <Row gap={1}>
        <Pressy onPress={copy} accessibilityRole="button" style={{ flex: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", minHeight: 48, borderRadius: R.md, backgroundColor: C.surface2 }}>
          <Icon name="link" size={18} color={C.text} /><Txt style={{ fontFamily: FONT.semibold }}>{t("postMenu.copyLink")}</Txt>
        </Pressy>
        <Pressy onPress={other} accessibilityRole="button" style={{ flex: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", minHeight: 48, borderRadius: R.md, backgroundColor: C.surface2 }}>
          <Icon name="share" size={18} color={C.text} /><Txt style={{ fontFamily: FONT.semibold }} numberOfLines={1}>{t("share.other")}</Txt>
        </Pressy>
      </Row>}
    </Sheet>
  );
}
