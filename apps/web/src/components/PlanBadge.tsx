import { useI18n } from "../lib/i18n";
import { badgeOf, usePlans } from "../lib/plans";
import { BADGE_GLYPHS, txt } from "../lib/verification";

/**
 * شارة الاشتراك: دائرة صغيرة بلون الباقة ورمزها، منفصلة عن شارة التوثيق (لا تحمل ختم التوثيق).
 * لا تظهر إلا إن كانت مزايا الباقة تتضمن الشارة، والاسم في التلميح ولقارئ الشاشة.
 */
export function PlanBadge({ plan, size = 16 }: { plan?: string | null; size?: number }) {
  const { t, locale } = useI18n();
  usePlans();
  if (!plan || plan === "free") return null;
  const b = badgeOf(plan);
  if (b && !b.badge) return null;
  const color = b?.color ?? "#A855F7";
  const g = BADGE_GLYPHS[b?.icon ?? "star"] ?? BADGE_GLYPHS.star;
  const label = t("subs.badgeTitle", { name: b ? txt(b.name, locale) : plan });
  return (
    <span className="plan-badge" role="img" aria-label={label} title={label} data-testid="plan-badge" data-plan={plan} style={{ display: "inline-flex", flexShrink: 0 }}>
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10.5" fill={color} />
        <circle cx="12" cy="12" r="10.5" fill="none" stroke="#fff" strokeOpacity={0.55} strokeWidth={1.2} />
        <path d={g.d} fill={g.fill ? "#fff" : "none"} stroke="#fff" strokeWidth={g.fill ? 0.6 : 2} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
