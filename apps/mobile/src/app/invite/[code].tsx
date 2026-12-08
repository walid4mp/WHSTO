import { useEffect, useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { ErrorState, Header, Loading, Screen } from "../../components/ui";

/** قبول دعوة مجتمع (نفس /invite/:code في الويب) ثم الانتقال إلى المجتمع */
export default function InviteAccept() {
  const { t } = useI18n();
  const { code = "" } = useLocalSearchParams<{ code: string }>();
  const [err, setErr] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    api<{ communityId: string; slug?: string }>(`/invites/${encodeURIComponent(code)}/accept`, { body: {} })
      .then((r) => { if (live) router.replace(`/c/${r.slug ?? r.communityId}`); }, (e) => { if (live) setErr(e); });
    return () => { live = false; };
  }, [code, attempt]);
  return (
    <Screen>
      <Header title={t("communities.title")} onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
      {err ? <ErrorState error={err} onRetry={() => { setErr(null); setAttempt((n) => n + 1); }} /> : <Loading />}
    </Screen>
  );
}
