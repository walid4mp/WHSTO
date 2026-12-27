import { useState } from "react";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { fmtDate, fmtMoney, fmtNum } from "../lib/format";
import { Async, Empty, Field, Modal, useAsync, useToast } from "./ui";
import { PlanBadge } from "./PlanBadge";

export const TX_CATS = ["recharge", "gifts", "rewards", "subscriptions", "adjustments"] as const;
export type TxCat = (typeof TX_CATS)[number];
export const DISPUTE_REASONS = ["not_received", "wrong_amount", "unauthorized", "duplicate", "gift_issue", "subscription_issue", "other"] as const;
type Detail = {
  transaction: { id: string; type: string; currency: string; amount: number; balanceAfter: number; note: string | null; createdAt: string; reference: string; status: string };
  related: ({ kind: "payment"; provider: string; status: string; amountCents: number; currency: string } | { kind: "subscription"; planKey: string; status: string; currentPeriodEnd: string } | { kind: "gift"; gift: string; quantity: number; coins: number }) | null;
  openDispute: { id: string; status: string } | null;
};
export type Dispute = { id: string; paymentId: string | null; walletTxId: string | null; reason: string; details: string; status: string; resolution: string | null; adjustCoins: number | null; resolvedAt: string | null; createdAt: string };

const label = (t: (k: string) => string, k: string, fallback: string) => { const v = t(k); return v === k ? fallback : v; };

/** تفاصيل عملية: المرجع والحالة والمبلغ والرصيد بعدها وما ترتبط به، مع نموذج الاعتراض */
export function TxDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const d = useAsync(() => api<Detail>(`/wallet/transactions/${id}`), [id]);
  const [disputing, setDisputing] = useState(false);
  return (
    <Modal title={t("ledger.details")} onClose={onClose}>
      <Async s={d}>{({ transaction: x, related, openDispute }) => disputing ? <DisputeForm txId={x.id} onDone={() => { setDisputing(false); d.reload(); }} /> : (
        <div className="stack" data-testid="tx-detail">
          <dl className="kv">
            <dt>{t("ledger.reference")}</dt><dd dir="ltr" data-testid="tx-ref"><code>{x.reference}</code></dd>
            <dt>{t("ledger.status")}</dt><dd><span className="badge badge-success">{t("ledger.completed")}</span></dd>
            <dt>{t("common.status")}</dt><dd>{label(t, `wallet.tx.${x.type}`, x.type)}</dd>
            <dt>{t("ledger.amount")}</dt><dd dir="ltr" style={{ color: x.amount < 0 ? "var(--danger)" : "var(--success)", fontWeight: 700 }}>{x.amount > 0 ? "+" : ""}{fmtNum(x.amount, locale)}</dd>
            <dt>{t("ledger.balanceAfter")}</dt><dd>{fmtNum(x.balanceAfter, locale)}</dd>
            <dt>{t("ledger.date")}</dt><dd>{fmtDate(x.createdAt, locale)}</dd>
            {related && <><dt>{t("ledger.related")}</dt><dd data-testid="tx-related">{t(`ledger.kinds.${related.kind}`)}{" · "}
              {related.kind === "payment" && <>{fmtMoney(related.amountCents, related.currency, locale)} · {label(t, `ledger.payStatus.${related.status}`, related.status)} · {related.provider}</>}
              {related.kind === "subscription" && <><PlanBadge plan={related.planKey} size={14} /> {related.planKey} · {label(t, `subs.status.${related.status}`, related.status)}</>}
              {related.kind === "gift" && <>{related.gift} ×{related.quantity}</>}
            </dd></>}
          </dl>
          {openDispute ? <div className="alert alert-info">{t("ledger.openDispute")} ({t(`ledger.dstatus.${openDispute.status}`)})</div>
            : <button className="btn btn-ghost btn-sm" data-testid="tx-dispute" onClick={() => setDisputing(true)}>{t("ledger.dispute")}</button>}
        </div>
      )}</Async>
    </Modal>
  );
}

function DisputeForm({ txId, onDone }: { txId: string; onDone: () => void }) {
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
    <form className="stack" data-testid="dispute-form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <b>{t("ledger.disputeTitle")}</b>
      <Field label={t("ledger.reason")}><select className="input" value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>{DISPUTE_REASONS.map((r) => <option key={r} value={r}>{t(`ledger.reasons.${r}`)}</option>)}</select></Field>
      <Field label={t("ledger.detailsField")}><textarea className="textarea" maxLength={2000} value={details} onChange={(e) => setDetails(e.target.value)} /></Field>
      {err && <div className="alert alert-error" role="alert">{err}</div>}
      <button className="btn btn-primary btn-block" disabled={busy || details.trim().length < 10}>{t("ledger.send")}</button>
    </form>
  );
}

export function DisputeList() {
  const { t, locale } = useI18n();
  const d = useAsync(() => api<{ items: Dispute[] }>("/wallet/disputes"), []);
  return <Async s={d}>{({ items }) => items.length === 0 ? <Empty icon="shield" title={t("common.empty")} /> : (
    <div className="stack" data-testid="dispute-list">{items.map((x) => (
      <div key={x.id} className="card stack-1" data-testid="dispute-row">
        <div className="row between"><b>{t(`ledger.reasons.${x.reason}`)}</b><span className={`badge ${x.status === "resolved" ? "badge-success" : x.status === "rejected" ? "badge-danger" : "badge-warning"}`}>{t(`ledger.dstatus.${x.status}`)}</span></div>
        <p className="small">{x.details}</p>
        {x.resolution && <p className="small muted">{x.resolution}</p>}
        {x.adjustCoins ? <p className="small" dir="auto">{t("ledger.adjusted", { n: `${x.adjustCoins > 0 ? "+" : ""}${fmtNum(x.adjustCoins, locale)}` })}</p> : null}
        <span className="xs faint">{fmtDate(x.createdAt, locale)}</span>
      </div>
    ))}</div>
  )}</Async>;
}
