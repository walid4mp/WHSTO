import { useToast } from "./ui";
import { useT } from "./lib/i18n";

/** نافذة المشاركة في الهاتف، ونسخ الرابط حيث لا توجد */
export function useShare() {
  const { t } = useT(), toast = useToast();
  const copy = async (url: string) => { try { await navigator.clipboard.writeText(url); toast(t("mylink.copied")); } catch { prompt(t("mylink.copy"), url); } }; // الحافظة ممنوعة: يظهر ليُنسخ باليد
  return Object.assign(async (title: string, path: string) => {
    const url = location.origin + path;
    if (!navigator.share) return copy(url);
    await navigator.share({ title, url }).catch((e) => (e?.name === "AbortError" ? undefined : copy(url)));
  }, { copy });
}
