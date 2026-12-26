import { MAX_QTY } from "@whsto/store-api";
import { useT } from "./lib/i18n";

export function Qty({ value, onChange, label, busy }: { value: number; onChange(n: number): void; label: string; busy?: boolean }) {
  const { t } = useT();
  return <div className="qty" role="group" aria-label={label}><button type="button" aria-label={t("cart.less")} disabled={busy || value <= 1} onClick={() => onChange(value - 1)}>−</button><output aria-live="polite">{value}</output><button type="button" aria-label={t("cart.moreq")} disabled={busy || value >= MAX_QTY} onClick={() => onChange(value + 1)}>+</button></div>;
}
