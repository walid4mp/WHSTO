import { useState } from "react";
import { ScrollView, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { fmtDate, fmtNum } from "@whsto/i18n";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/useAsync";
import { Button, Card, ErrorState, Header, Loading, Notice, Row, Screen, Txt } from "../components/ui";
import { DisputeForm } from "../components/WalletLedger";
import { PlanBadge } from "../components/PlanBadge";
import { C, S } from "../lib/theme";

type Detail = {
  transaction: { id: string; type: string; amount: number; balanceAfter: number; createdAt: string; reference: string };
  related: { kind: "payment" | "subscription" | "gift"; provider?: string; status?: string; amountCents?: number; currency?: string; planKey?: string; gift?: string; quantity?: number } | null;
  openDispute: { id: string; status: string } | null;
};

/** تفاصيل عملية في المحفظة: المرجع والحالة والمبلغ والرصيد بعدها وما ترتبط به، مع الاعتراض */
export default function WalletTx() {
  const { t, locale } = useI18n();
  const { id } = useLocalSearchParams<{ id: string }>();
  const d = useAsync(() => api<Detail>(`/wallet/transactions/${id}`), [id]);
  const [disputing, setDisputing] = useState(false);
  const label = (k: string, f: string) => { const v = t(k); return v === k ? f : v; };
  const line = (k: string, v: React.ReactNode, testID?: string) => <Row style={{ justifyContent: "space-between", paddingVertical: 6 }} testID={testID}><Txt variant="muted">{t(k)}</Txt>{typeof v === "string" ? <Txt variant="bold">{v}</Txt> : v}</Row>;
  return (
    <Screen>
      <Header title={t("ledger.details")} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: S(2), gap: S(2) }}>
        {d.loading && !d.data ? <Loading /> : d.error && !d.data ? <ErrorState error={d.error} onRetry={d.reload} /> : d.data && (() => {
          const { transaction: x, related, openDispute } = d.data;
          if (disputing) return <DisputeForm txId={x.id} onDone={() => { setDisputing(false); d.reload(); }} />;
          return <>
            <View testID="tx-detail"><Card>
              {line("ledger.reference", x.reference, "tx-ref")}
              {line("ledger.status", t("ledger.completed"))}
              {line("common.status", label(`wallet.tx.${x.type}`, x.type))}
              {line("ledger.amount", <Txt variant="bold" style={{ color: x.amount < 0 ? C.danger : C.success }}>{x.amount > 0 ? "+" : ""}{fmtNum(x.amount, locale)}</Txt>)}
              {line("ledger.balanceAfter", fmtNum(x.balanceAfter, locale))}
              {line("ledger.date", fmtDate(x.createdAt, locale))}
              {related && line("ledger.related", <Row gap={0.5} style={{ flexShrink: 1 }}>
                {related.kind === "subscription" && <PlanBadge plan={related.planKey} size={14} />}
                <Txt variant="bold" style={{ flexShrink: 1 }}>{t(`ledger.kinds.${related.kind}`)}{related.kind === "gift" ? ` · ${related.gift} ×${related.quantity}` : related.kind === "payment" ? ` · ${label(`ledger.payStatus.${related.status}`, related.status ?? "")}` : ` · ${related.planKey}`}</Txt>
              </Row>, "tx-related")}
            </Card></View>
            <View>{openDispute ? <Notice text={`${t("ledger.openDispute")} (${t(`ledger.dstatus.${openDispute.status}`)})`} />
              : <Button kind="ghost" title={t("ledger.dispute")} onPress={() => setDisputing(true)} testID="tx-dispute" />}</View>
          </>;
        })()}
      </ScrollView>
    </Screen>
  );
}
