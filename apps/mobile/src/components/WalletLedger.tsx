import { useState } from "react";
import { View } from "react-native";
import { fmtDate, fmtNum } from "@whsto/i18n";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { useAsync } from "../lib/useAsync";
import { Button, Card, Chip, Empty, ErrorState, Field, Loading, Notice, Row, Txt, useToast } from "./ui";
import { C, S } from "../lib/theme";

/** (مطابق للموقع) فئات سجل المحفظة وأسباب الاعتراض وقائمة اعتراضاتي */
export const TX_CATS = ["recharge", "gifts", "rewards", "subscriptions", "adjustments"] as const;
export type TxCat = (typeof TX_CATS)[number];
export const DISPUTE_REASONS = ["not_received", "wrong_amount", "unauthorized", "duplicate", "gift_issue", "subscription_issue", "other"] as const;
type Dispute = { id: string; reason: string; details: string; status: string; resolution: string | null; adjustCoins: number | null; createdAt: string };

export function DisputeList({ reloadKey = 0 }: { reloadKey?: number }) {
  const { t, locale } = useI18n();
  const d = useAsync(() => api<{ items: Dispute[] }>("/wallet/disputes"), [reloadKey]);
  if (d.loading && !d.data) return <Loading />;
  if (d.error && !d.data) return <ErrorState error={d.error} onRetry={d.reload} />;
  if (!d.data?.items.length) return <Empty icon="shield" title={t("common.empty")} />;
  return (
    <View style={{ gap: S(1) }} testID="dispute-list">
      {d.data.items.map((x) => (
        <Card key={x.id} style={{ gap: 4 }}>
          <Row style={{ justifyContent: "space-between" }}><Txt variant="bold">{t(`ledger.reasons.${x.reason}`)}</Txt>
            <Txt variant="small" style={{ color: x.status === "resolved" ? C.success : x.status === "rejected" ? C.danger : C.gold }}>{t(`ledger.dstatus.${x.status}`)}</Txt></Row>
          <Txt variant="small">{x.details}</Txt>
          {!!x.resolution && <Txt variant="muted">{x.resolution}</Txt>}
          {!!x.adjustCoins && <Txt variant="small">{t("ledger.adjusted", { n: `${x.adjustCoins > 0 ? "+" : ""}${fmtNum(x.adjustCoins, locale)}` })}</Txt>}
          <Txt variant="faint">{fmtDate(x.createdAt, locale)}</Txt>
        </Card>
      ))}
    </View>
  );
}

export function DisputeForm({ txId, onDone }: { txId: string; onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [reason, setReason] = useState<(typeof DISPUTE_REASONS)[number]>("other");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async () => {
    setBusy(true); setErr(null);
    try { await api("/wallet/disputes", { body: { walletTxId: txId, reason, details: details.trim() } }); toast(t("ledger.sent")); onDone(); }
    catch (e) { setErr(errorText(e, t)); setBusy(false); }
  };
  return (
    <View style={{ gap: S(1.5) }} testID="dispute-form">
      <Txt variant="bold">{t("ledger.disputeTitle")}</Txt>
      <Txt variant="muted">{t("ledger.reason")}</Txt>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: S(1) }}>{DISPUTE_REASONS.map((r) => <Chip key={r} label={t(`ledger.reasons.${r}`)} active={reason === r} onPress={() => setReason(r)} />)}</View>
      <Field label={t("ledger.detailsField")} value={details} onChangeText={setDetails} multiline maxLength={2000} testID="dispute-details" />
      {err && <Notice text={err} />}
      <Button title={t("ledger.send")} loading={busy} disabled={busy || details.trim().length < 10} onPress={send} testID="dispute-send" />
    </View>
  );
}
