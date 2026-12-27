import { useState } from "react";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { fmtDate, fmtMoney, fmtNum } from "../../lib/format";
import { Async, Empty, Field, Modal, Tabs, UserLine, useAsync, useToast } from "../../components/ui";
import type { Perm, UC } from "./shared";

type Tx = { id: string; type: string; currency: string; amount: number; balanceAfter: number; refType: string | null; refId: string | null; note: string | null; createdAt: string; user: UC };
type Disp = { id: string; reason: string; details: string; status: string; resolution: string | null; adjustCoins: number | null; createdAt: string; user: UC;
  transaction: { id: string; type: string; amount: number; currency: string; createdAt: string } | null; payment: { id: string; provider: string; status: string; amountCents: number; currency: string } | null };
const TX_TYPES = ["recharge", "gift_sent", "gift_received", "refund", "promo_credit", "promotion_spend", "promotion_refund", "admin_adjust", "subscription_spend", "subscription_earn", "payout", "reward", "sticker_purchase"];

/** مراجعة معاملات المحفظة (للقراءة؛ التعديل يتم فقط عبر تسوية اعتراض أو تعديل رصيد مسجّل) */
export function AdminTransactions() {
  const { t, locale } = useI18n();
  const [q, setQ] = useState({ userId: "", type: "", minAbs: "", days: "30" });
  const [applied, setApplied] = useState(q);
  const list = useAsync(() => api<{ items: Tx[] }>("/admin/finance/transactions", { query: Object.fromEntries(Object.entries(applied).filter(([, v]) => v.trim() !== "")) }), [applied]);
  const label = (k: string) => { const v = t(`wallet.tx.${k}`); return v === `wallet.tx.${k}` ? k : v; };
  return (
    <div className="stack">
      <form className="card row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }} onSubmit={(e) => { e.preventDefault(); setApplied(q); }}>
        <Field label={t("subs.admin.userId")}><input className="input" dir="ltr" value={q.userId} onChange={(e) => setQ({ ...q, userId: e.target.value })} /></Field>
        <Field label={t("common.status")}><select className="input" value={q.type} onChange={(e) => setQ({ ...q, type: e.target.value })}><option value="">{t("subs.admin.allTypes")}</option>{TX_TYPES.map((x) => <option key={x} value={x}>{label(x)}</option>)}</select></Field>
        <Field label={t("subs.admin.minAbs")}><input className="input" type="number" min={1} value={q.minAbs} onChange={(e) => setQ({ ...q, minAbs: e.target.value })} /></Field>
        <Field label={t("subs.admin.days")}><input className="input" type="number" min={1} max={365} value={q.days} onChange={(e) => setQ({ ...q, days: e.target.value })} /></Field>
        <button className="btn btn-primary btn-sm">{t("common.search")}</button>
      </form>
      <Async s={list}>{(d) => d.items.length === 0 ? <Empty icon="wallet" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table" data-testid="admin-tx"><thead><tr><th>{t("common.date")}</th><th>{t("subs.admin.user")}</th><th>{t("common.status")}</th><th>{t("ledger.amount")}</th><th>{t("ledger.balanceAfter")}</th><th>{t("ledger.reference")}</th></tr></thead>
          <tbody>{d.items.map((x) => (
            <tr key={x.id}><td className="small">{fmtDate(x.createdAt, locale)}</td><td><UserLine u={x.user} size={24} /></td>
              <td>{label(x.type)} <span className="xs faint">{x.currency}</span>{x.note && <div className="xs faint ellipsis" style={{ maxWidth: 220 }}>{x.note}</div>}</td>
              <td dir="ltr" style={{ color: x.amount < 0 ? "var(--danger)" : "var(--success)", fontWeight: 700 }}>{x.amount > 0 ? "+" : ""}{fmtNum(x.amount, locale)}</td>
              <td>{fmtNum(x.balanceAfter, locale)}</td><td dir="ltr"><code className="xs">TX-{x.id.slice(0, 8).toUpperCase()}</code></td></tr>
          ))}</tbody></table></div>
      )}</Async>
    </div>
  );
}

/** الاعتراضات: المراجعة ثم القبول (مع تعديل رصيد اختياري يُنفَّذ مرة واحدة) أو الرفض؛ القرار يصل للمستخدم */
export function AdminDisputes({ can }: { can: (p: Perm) => boolean }) {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState<"open" | "reviewing" | "resolved" | "rejected">("open");
  const list = useAsync(() => api<{ items: Disp[] }>("/admin/finance/disputes", { query: { status } }), [status]);
  const [act, setAct] = useState<Disp | null>(null);
  return (
    <div className="stack">
      <Tabs value={status} onChange={setStatus} items={(["open", "reviewing", "resolved", "rejected"] as const).map((s) => [s, t(`ledger.dstatus.${s}`)])} />
      <Async s={list}>{(d) => d.items.length === 0 ? <Empty icon="shield" title={t("common.empty")} /> : (
        <div className="stack" data-testid="admin-disputes">{d.items.map((x) => (
          <div key={x.id} className="card stack-1" data-testid="admin-dispute">
            <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}><UserLine u={x.user} size={28} /><span className="badge">{t(`ledger.reasons.${x.reason}`)}</span></div>
            <p className="small">{x.details}</p>
            {x.transaction && <p className="xs faint" dir="auto">{t(`wallet.tx.${x.transaction.type}`)} · <span dir="ltr">{x.transaction.amount > 0 ? "+" : ""}{fmtNum(x.transaction.amount, locale)}</span> · {fmtDate(x.transaction.createdAt, locale)} · <code>TX-{x.transaction.id.slice(0, 8).toUpperCase()}</code></p>}
            {x.payment && <p className="xs faint">{x.payment.provider} · {fmtMoney(x.payment.amountCents, x.payment.currency, locale)} · {x.payment.status}</p>}
            {x.resolution && <p className="small muted">{x.resolution}{x.adjustCoins ? ` (${x.adjustCoins > 0 ? "+" : ""}${x.adjustCoins})` : ""}</p>}
            <span className="xs faint">{fmtDate(x.createdAt, locale)}</span>
            {can("finance.manage") && (x.status === "open" || x.status === "reviewing") && <button className="btn btn-primary btn-sm" style={{ alignSelf: "flex-start" }} data-testid="dispute-resolve" onClick={() => setAct(x)}>{t("subs.admin.resolve")}</button>}
          </div>
        ))}</div>
      )}</Async>
      {act && <Resolve d={act} onClose={() => setAct(null)} onDone={() => { setAct(null); list.reload(); }} />}
    </div>
  );
}

function Resolve({ d, onClose, onDone }: { d: Disp; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [status, setStatus] = useState<"reviewing" | "resolved" | "rejected">(d.status === "open" ? "reviewing" : "resolved");
  const [resolution, setResolution] = useState("");
  const [adjust, setAdjust] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setErr(null);
    const adj = adjust.trim() === "" ? undefined : Number(adjust);
    try { await api(`/admin/finance/disputes/${d.id}/resolve`, { body: { status, resolution: resolution.trim(), ...(status === "resolved" && adj ? { adjustCoins: adj } : {}) } }); toast(t("common.saved")); onDone(); }
    catch (e) { setErr(errorText(e, t)); setBusy(false); }
  };
  return (
    <Modal title={t("subs.admin.resolve")} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <Field label={t("subs.admin.setStatus")}><select className="input" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>{(["reviewing", "resolved", "rejected"] as const).map((s) => <option key={s} value={s}>{t(`ledger.dstatus.${s}`)}</option>)}</select></Field>
        <Field label={t("subs.admin.resolution")}><textarea className="textarea" maxLength={1000} value={resolution} onChange={(e) => setResolution(e.target.value)} required minLength={5} /></Field>
        {status === "resolved" && <Field label={t("subs.admin.adjust")}><input className="input" type="number" dir="ltr" value={adjust} onChange={(e) => setAdjust(e.target.value)} /></Field>}
        {err && <div className="alert alert-error" role="alert">{err}</div>}
        <button className="btn btn-primary btn-block" disabled={busy || resolution.trim().length < 5}>{t("common.confirm")}</button>
      </form>
    </Modal>
  );
}
