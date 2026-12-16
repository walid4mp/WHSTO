import { useRef, useState, type ReactNode } from "react";
import { Platform, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { confirmAction } from "../lib/confirm";
import { WEB_URL } from "../lib/config";
import { haptic } from "../lib/motion";
import { DownloadDenied, downloadPost } from "../lib/download";
import { ActionSheet, IconButton, Txt, useToast, type SheetAction } from "./ui";
import { Icon } from "./Icon";
import { Appear } from "./motion";
import { ShareSheet } from "./ShareSheet";
import { C, FONT, R, S } from "../lib/theme";

type Post = Record<string, any>;
export const REPORT_REASONS = ["spam", "harassment", "hate", "violence", "nudity", "self_harm", "misinformation", "scam", "impersonation", "minor_safety", "ip_violation", "other"] as const;
export const postLink = (id: string) => `${WEB_URL}/post/${id}`;

/** هل في المنشور صورة أو مقطع جاهز يمكن حفظه؟ */
export const hasSavableMedia = (p: Post) => (p.media ?? []).some((m: { kind: string; status: string }) => m.status === "ready" && (m.kind === "image" || m.kind === "video"));
/** إعادة نشر خالصة (بلا تعليق): تُعرض كإشارة إلى الأصل لا كمنشور مستقل */
export const isPureRepost = (p: Post) => !!p.repostOf && !p.body;

export type PostMenuOptions = {
  post: Post;
  setPost: (fn: (p: Post) => Post) => void;
  /** يزيل المنشور من القائمة الحالية (حذف، غير مهتم) */
  onRemoved?: (id: string) => void;
  /** يخفي كل منشورات المؤلف من القائمة الحالية (حظر أو كتم) */
  onAuthorHidden?: (authorId: string) => void;
  onEdit?: () => void;
};

/**
 * قائمة خيارات المنشور ونافذة المشاركة والتنزيل، مشتركة بين بطاقة المنشور وشاشة الريلز.
 * كل إجراء يمر بالخادم الذي يتحقق من الصلاحية (المالك، السماح بالتنزيل، الحظر…)، والواجهة تعرض النتيجة الفعلية.
 */
export function usePostMenu({ post, setPost, onRemoved, onAuthorHidden, onEdit }: PostMenuOptions) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const [menu, setMenu] = useState<null | "main" | "report">(null);
  const [sharing, setSharing] = useState(false);
  const [dl, setDl] = useState<number | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const realId: string = post.postId ?? post.id;
  const a = post.author ?? {};
  const mine = !!user && user.id === a.id;
  const sponsored = !!post.sponsored;
  const name = a.displayName ?? a.username ?? "";

  const run = async (fn: () => Promise<unknown>, done?: string) => { try { await fn(); if (done) toast(done); return true; } catch (e) { toast(errorText(e, t)); return false; } };
  const togglePin = async () => {
    const was = !!post.pinned;
    setPost((p) => ({ ...p, pinned: !was }));
    if (!(await run(() => api(`/posts/${realId}/pin`, { method: was ? "DELETE" : "POST" }), t(was ? "postMenu.unpinnedToast" : "postMenu.pinnedToast")))) setPost((p) => ({ ...p, pinned: was }));
  };
  const download = async () => {
    if (dl !== null) return;
    const c = new AbortController(); ctl.current = c;
    setDl(0);
    try {
      await downloadPost(realId, (p) => setDl(p), c.signal);
      haptic.success();
      toast(t(Platform.OS === "web" ? "postMenu.downloadedWeb" : "postMenu.downloaded"));
    } catch (e) {
      if (c.signal.aborted) return;
      toast(e instanceof DownloadDenied ? t("postMenu.downloadDenied") : e instanceof Error && !("status" in e) ? t("postMenu.downloadFailed") : errorText(e, t));
    } finally { ctl.current = null; setDl(null); }
  };
  const remove = async () => {
    if (!(await confirmAction(t("feed.deletePost"), post.body?.slice(0, 80) ?? "", t("common.delete"), t("common.cancel")))) return;
    if (await run(() => api(`/posts/${realId}`, { method: "DELETE" }), t("feed.deleted"))) onRemoved?.(post.id);
  };
  const block = async () => {
    if (!(await confirmAction(t("postMenu.block", { name }), t("postMenu.blockConfirm"), t("common.block"), t("common.cancel")))) return;
    if (await run(() => api(`/users/${a.id}/block`, { method: "POST" }), t("postMenu.blocked"))) (onAuthorHidden ?? (() => onRemoved?.(post.id)))(a.id);
  };
  const mute = async () => { if (await run(() => api(`/users/${a.id}/mute`, { method: "POST" }), t("postMenu.muted"))) (onAuthorHidden ?? (() => onRemoved?.(post.id)))(a.id); };
  const report = (reason: string) => run(() => api("/reports", { body: { targetType: "post", targetId: realId, reason } }), t("report.sent"));

  const canPin = mine && post.status === "published" && !post.communityId && !isPureRepost(post);
  const canDownload = !sponsored && (mine || !!post.allowDownload) && hasSavableMedia(post);
  const actions: SheetAction[] = [
    ...(mine && onEdit && !isPureRepost(post) ? [{ label: t("postMenu.edit"), icon: "edit", onPress: onEdit }] : []),
    ...(canPin ? [{ label: t(post.pinned ? "postMenu.unpin" : "postMenu.pin"), icon: "pin", onPress: togglePin }] : []),
    { label: t("postMenu.copyLink"), icon: "link", onPress: async () => { await Clipboard.setStringAsync(postLink(realId)); toast(t("postMenu.linkCopied")); } },
    ...(canDownload ? [{ label: t("postMenu.download"), icon: "download", onPress: download }] : []),
    ...(!mine && !sponsored && user ? [
      ...(onRemoved ? [{ label: t("feed.notInterested"), icon: "eye", onPress: () => run(() => api(`/posts/${realId}/not-interested`, { method: "POST" })).then((ok) => { if (ok) onRemoved(post.id); }) }] : []),
      ...(a.id ? [
        { label: t("postMenu.mute", { name }), icon: "volume-off", onPress: mute },
        { label: t("postMenu.block", { name }), icon: "block", destructive: true, onPress: block },
      ] : []),
      { label: t("common.report"), icon: "flag", destructive: true, onPress: () => setMenu("report") },
    ] : []),
    ...(mine ? [{ label: t("feed.deletePost"), icon: "trash", destructive: true, onPress: remove }] : []),
  ];

  const node: ReactNode = (
    <>
      <ActionSheet visible={menu === "main"} onClose={() => setMenu(null)} title={t("postMenu.options")} actions={actions} />
      <ActionSheet visible={menu === "report"} onClose={() => setMenu(null)} title={t("report.title")} actions={REPORT_REASONS.map((r) => ({ label: t(`report.reasons.${r}`), onPress: () => { void report(r); } }))} />
      {sharing && <ShareSheet postId={realId} onClose={() => setSharing(false)} onShared={() => setPost((p) => ({ ...p, counts: p.counts ? { ...p.counts, shares: (p.counts.shares ?? 0) + 1 } : p.counts }))} />}
      {dl !== null && (
        <Appear kind="fade" style={{ position: "absolute", top: S(1), alignSelf: "center", zIndex: 5 }}>
          <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: S(1), backgroundColor: C.surface3, borderRadius: R.pill, paddingStart: S(1.5), paddingEnd: 4, minHeight: 40, borderWidth: 1, borderColor: C.borderStrong }}>
            <Icon name="download" size={16} color={C.gold} />
            <Txt variant="small" style={{ fontFamily: FONT.semibold }}>{t("postMenu.downloading", { p: Math.round(dl * 100) })}</Txt>
            <IconButton name="x" size={16} label={t("upload.cancel")} onPress={() => ctl.current?.abort()} />
          </View>
        </Appear>
      )}
    </>
  );
  return {
    openMenu: () => { if (!user) { router.push("/login"); return; } setMenu("main"); },
    openShare: () => { if (!user) { router.push("/login"); return; } setSharing(true); },
    node, mine, realId,
  };
}
