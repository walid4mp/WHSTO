import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { typeOf, useVerificationTypes } from "../lib/verification";
import { Icon } from "./Icon";

export type PostLinkValue = { url: string; label: string };

/** هل يملك الحساب الحالي ميزة الرابط على الفيديو (توثيق فعّال يمنح videoLinks) */
export function useCanLinkVideos() {
  const { user } = useAuth();
  useVerificationTypes();
  return !!typeOf(user?.verifiedType)?.benefits.videoLinks;
}

/** حقلا الرابط في محرر الريلز/الفيديو؛ لغير الموثّقين تظهر الميزة مقفلة مع رابط إلى صفحة التوثيق */
export function PostLinkFields({ value, onChange }: { value: PostLinkValue; onChange: (v: PostLinkValue) => void }) {
  const { t } = useI18n();
  const can = useCanLinkVideos();
  if (!can) return (
    <Link to="/settings" className="row small muted" style={{ gap: 6 }} data-testid="post-link-locked"><Icon name="link" size={16} /> {t("postLink.add")} · {t("postLink.locked")}</Link>
  );
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="post-link-fields">
      <span className="small bold row" style={{ gap: 6 }}><Icon name="link" size={16} /> {t("postLink.add")}</span>
      <input className="input" dir="ltr" type="url" inputMode="url" maxLength={500} placeholder={t("postLink.url")} data-testid="post-link-url" value={value.url} onChange={(e) => onChange({ ...value, url: e.target.value })} />
      <input className="input" maxLength={40} placeholder={t("postLink.label")} data-testid="post-link-label" value={value.label} onChange={(e) => onChange({ ...value, label: e.target.value })} />
    </div>
  );
}
/** جسم الطلب: يُرسل الرابط فقط إذا كُتب */
export const linkBody = (v: PostLinkValue) => (v.url.trim() ? { link: { url: v.url.trim(), ...(v.label.trim() ? { label: v.label.trim() } : {}) } } : {});

/** زر الرابط فوق الريلز/الفيديو: يفتح في نافذة جديدة بلا تمرير المُحيل */
export function PostLinkButton({ link, overlay }: { link?: { url: string; label: string | null } | null; overlay?: boolean }) {
  const { t } = useI18n();
  if (!link) return null;
  let host = "";
  try { host = new URL(link.url).hostname.replace(/^www\./, ""); } catch { return null; }
  return (
    <a className={`post-link-btn${overlay ? " overlay" : ""}`} href={link.url} target="_blank" rel="noopener noreferrer nofollow ugc" data-testid="post-link" onClick={(e) => e.stopPropagation()} title={link.url}>
      <Icon name="link" size={16} /><span className="post-link-label">{link.label || t("postLink.visit")}</span><span className="post-link-host" dir="ltr">{host}</span>
    </a>
  );
}
