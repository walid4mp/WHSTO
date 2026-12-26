import { THEMES } from "@whsto/store-api";
import { accentOf, ACCENTS } from "@whsto/store-shared";
import { useT } from "../../lib/i18n";

export type Theme = { template: (typeof THEMES)[number]; accent?: string };
/** اختيار شكل الواجهة ولونها */
export function Look({ slug, theme, onChange }: { slug: string; theme: Theme; onChange(t: Theme): void }) {
  const { t } = useT(), now = accentOf({ slug, theme }).toLowerCase(), custom = !ACCENTS.includes(now);
  return <>
    <fieldset className="opts"><legend>{t("sell.template")}</legend>{THEMES.map((x) => <label key={x}><input type="radio" name="template" checked={theme.template === x} onChange={() => onChange({ ...theme, template: x })} /><span>{t(`sell.template.${x}`)}</span></label>)}</fieldset>
    <fieldset className="opts swatches"><legend>{t("sell.accent")}</legend>{ACCENTS.map((c) => <label key={c}><input type="radio" name="accent" aria-label={c} checked={now === c} onChange={() => onChange({ ...theme, accent: c })} /><span style={{ background: c }} /></label>)}
      <label className={custom ? "own on" : "own"}>{t("sell.accent_custom")}<input type="color" value={now} onChange={(e) => onChange({ ...theme, accent: e.target.value })} /></label></fieldset>
  </>;
}
