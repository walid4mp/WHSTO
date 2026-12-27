import { useRef, useState } from "react";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { ActionSheet, useToast } from "./ui";

/** أسباب البلاغ الموحّدة (نفس قائمة الخادم) */
export const REPORT_REASONS = ["spam", "harassment", "threat", "hate", "violence", "nudity", "inappropriate", "self_harm", "misinformation", "scam", "impersonation", "minor_safety", "ip_violation", "other"] as const;
export type MuteScope = { posts: boolean; stories: boolean } | null;

/** كتم بنطاق: المنشورات أو القصص أو كلاهما، أو إلغاء الكتم */
export function MuteSheet({ userId, name, current, onClose, onDone }: { userId: string; name: string; current?: MuteScope; onClose: () => void; onDone?: (s: MuteScope) => void }) {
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
  return <ActionSheet title={t("safety.muteTitle", { name })} onClose={onClose} actions={[
    { label: `${on(true, false) ? "✓ " : ""}${t("safety.mutePosts")}`, icon: "volume-off", onSelect: () => { void set(true, false); } },
    { label: `${on(false, true) ? "✓ " : ""}${t("safety.muteStories")}`, icon: "volume-off", onSelect: () => { void set(false, true); } },
    { label: `${on(true, true) ? "✓ " : ""}${t("safety.muteBoth")}`, icon: "volume-off", onSelect: () => { void set(true, true); } },
    ...(current ? [{ label: t("safety.unmute"), icon: "volume", onSelect: () => { void set(false, false); } }] : []),
  ]} />;
}

/** بلاغ: (للحساب) اختيار ما يُبلَّغ عنه ثم السبب. البلاغ المكرر لا يُنشئ سجلاً جديداً */
export function ReportFlow({ targetType, targetId, aspects, onClose }: { targetType: string; targetId: string; aspects?: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [aspect, setAspect] = useState<string | null>(aspects ? null : "");
  // القائمة تُغلق نفسها قبل تنفيذ الاختيار؛ الانتقال للخطوة الثانية لا يُغلق التدفق
  const picked = useRef(false);
  const send = async (reason: string) => {
    try {
      const r = await api<{ duplicate?: boolean }>("/reports", { body: { targetType, targetId, reason, ...(aspect ? { aspect } : {}) } });
      toast(t(r.duplicate ? "safety.reportDup" : "report.sent"));
    } catch (e) { toast(errorText(e, t)); }
  };
  if (aspect === null) return <ActionSheet title={t("safety.reportWhat")} onClose={() => setTimeout(() => { if (!picked.current) onClose(); }, 0)}
    actions={(["profile", "username", "avatar"] as const).map((a) => ({ label: t(`safety.aspect.${a}`), onSelect: () => { picked.current = true; setAspect(a); } }))} />;
  return <ActionSheet title={t("report.title")} onClose={onClose} actions={REPORT_REASONS.map((r) => ({ label: t(`report.reasons.${r}`), onSelect: () => { void send(r); } }))} />;
}
