import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { ActionSheet, useToast } from "./ui";

/** أسباب البلاغ الموحّدة (نفس قائمة الخادم والموقع) */
export const REPORT_REASONS = ["spam", "harassment", "threat", "hate", "violence", "nudity", "inappropriate", "self_harm", "misinformation", "scam", "impersonation", "minor_safety", "ip_violation", "other"] as const;
export type MuteScope = { posts: boolean; stories: boolean } | null;

/** كتم بنطاق: المنشورات أو القصص أو كلاهما، أو إلغاء الكتم */
export function MuteSheet({ visible, userId, name, current, onClose, onDone }: { visible: boolean; userId: string; name: string; current?: MuteScope; onClose: () => void; onDone?: (s: MuteScope) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const set = async (posts: boolean, stories: boolean) => {
    try {
      await api(`/users/${userId}/mute`, { method: "PUT", body: { posts, stories } });
      toast(t(posts || stories ? "safety.mutedToast" : "safety.unmutedToast"));
      onDone?.(posts || stories ? { posts, stories } : null);
    } catch (e) { toast(errorText(e, t)); }
  };
  const on = (p: boolean, s: boolean) => current?.posts === p && current?.stories === s;
  return <ActionSheet visible={visible} onClose={onClose} title={`${t("safety.muteTitle", { name })}\n${t("safety.muteHint")}`} actions={[
    { label: `${on(true, false) ? "✓ " : ""}${t("safety.mutePosts")}`, icon: "volume-off", onPress: () => { void set(true, false); } },
    { label: `${on(false, true) ? "✓ " : ""}${t("safety.muteStories")}`, icon: "volume-off", onPress: () => { void set(false, true); } },
    { label: `${on(true, true) ? "✓ " : ""}${t("safety.muteBoth")}`, icon: "volume-off", onPress: () => { void set(true, true); } },
    ...(current ? [{ label: t("safety.unmute"), icon: "volume", onPress: () => { void set(false, false); } }] : []),
  ]} />;
}

/** بلاغ: (للحساب) اختيار ما يُبلَّغ عنه ثم السبب. البلاغ المكرر لا يُنشئ سجلاً جديداً */
export function ReportFlow({ visible, targetType, targetId, aspects, onClose }: { visible: boolean; targetType: string; targetId: string; aspects?: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [aspect, setAspect] = useState<string | null>(aspects ? null : "");
  useEffect(() => { if (visible) setAspect(aspects ? null : ""); }, [visible, aspects]);
  const send = async (reason: string) => {
    try {
      const r = await api<{ duplicate?: boolean }>("/reports", { body: { targetType, targetId, reason, ...(aspect ? { aspect } : {}) } });
      toast(t(r.duplicate ? "safety.reportDup" : "report.sent"));
    } catch (e) { toast(errorText(e, t)); }
  };
  // القائمة تُغلق نفسها قبل تنفيذ الاختيار؛ اختيار الجانب ينقل للخطوة الثانية بدل إنهاء التدفق
  let picked = false;
  return <>
    <ActionSheet visible={visible && aspect === null} onClose={() => setTimeout(() => { if (!picked) onClose(); }, 0)} title={t("safety.reportWhat")}
      actions={(["profile", "username", "avatar"] as const).map((a) => ({ label: t(`safety.aspect.${a}`), onPress: () => { picked = true; setAspect(a); } }))} />
    <ActionSheet visible={visible && aspect !== null} onClose={onClose} title={t("report.title")} actions={REPORT_REASONS.map((r) => ({ label: t(`report.reasons.${r}`), onPress: () => { void send(r); } }))} />
  </>;
}
