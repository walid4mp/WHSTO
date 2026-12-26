import { accentOf, inkOn } from "@whsto/store-shared";
import type { CSSProperties } from "react";
import { Link } from "react-router-dom";

type Front = { slug: string; name: string; theme: { template: "classic" | "minimal" | "bold"; accent?: string }; logoUrl: string | null; coverUrl: string | null };
export const frontStyle = (s: Pick<Front, "slug" | "theme">) => { const a = accentOf(s); return { "--accent": a, "--on-accent": inkOn(a) } as CSSProperties; };

/**
 * واجهة المتجر: العنصر الذي يميّز WHSTO STORE. المظلة واللافتة بلون التاجر وقالبه، وتظهر كما هي
 * في السوق وصفحة المتجر ومعاينة الإعدادات.
 */
export function Shopfront({ store: s, to, place, shut }: { store: Front; to?: string; place?: string; /** محل مغلق في الشارع: زينة لا متجر */ shut?: boolean }) {
  const body = <>
    <span className="sign">{s.name}</span>
    <span className="awning" aria-hidden="true" />
    <span className="window" aria-hidden="true">
      {s.coverUrl ? <img src={s.coverUrl} alt="" loading="lazy" /> : null}
      {s.logoUrl ? <img className="logo" src={s.logoUrl} alt="" loading="lazy" /> : null}
      {!s.coverUrl && !s.logoUrl && <span className="mono">{[...s.name.trim()][0] ?? ""}</span>}
    </span>
    {place && <span className="place">{place}</span>}
  </>;
  const p = { className: `front ${s.theme.template}${shut ? " shut" : ""}`, style: frontStyle(s) };
  return to ? <Link to={to} {...p}>{body}</Link> : <div {...p}>{body}</div>;
}
