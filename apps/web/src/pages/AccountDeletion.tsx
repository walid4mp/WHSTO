import { Link } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { SiteShell } from "./Site";

/**
 * صفحة عامة لطلب حذف الحساب (تطلبها Google Play): تشرح الخطوات وما يُحذف وما يُحتفظ به،
 * مطابقةً لما يفعله الخادم فعلاً في deleteAccount.
 */
export default function AccountDeletion() {
  const { t } = useI18n();
  return (
    <SiteShell>
      <main className="page prose" data-testid="account-deletion-page">
        <h1 className="h1">{t("delAcc.title")}</h1>
        <p className="muted">{t("delAcc.sub")}</p>
        <h2 className="h3">{t("delAcc.stepsTitle")}</h2>
        <ol>
          {(["s1", "s2", "s3", "s4"] as const).map((k) => <li key={k}>{t(`delAcc.${k}`)}</li>)}
        </ol>
        <p><Link className="btn btn-primary" to="/settings" data-testid="account-deletion-go">{t("delAcc.go")}</Link></p>
        <h2 className="h3">{t("delAcc.deletedTitle")}</h2>
        <ul>{(["d1", "d2", "d3", "d4"] as const).map((k) => <li key={k}>{t(`delAcc.${k}`)}</li>)}</ul>
        <h2 className="h3">{t("delAcc.keptTitle")}</h2>
        <ul>{(["k1", "k2"] as const).map((k) => <li key={k}>{t(`delAcc.${k}`)}</li>)}</ul>
        <p className="small muted">{t("delAcc.noAccess")} <a href="https://whsto.com/contact/">{t("delAcc.contact")}</a></p>
      </main>
    </SiteShell>
  );
}
