import { ICON_PATHS as P } from "@whsto/icons";
export function Icon({ name, size = 22, fill = false, className, label }: { name: keyof typeof P | string; size?: number; fill?: boolean; className?: string; label?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden={label ? undefined : true} role={label ? "img" : undefined} aria-label={label}>
      <path d={P[name] ?? P.info} />
    </svg>
  );
}
