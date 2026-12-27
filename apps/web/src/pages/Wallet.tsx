import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { fmtDate, fmtMoney, fmtNum } from "../lib/format";
import { Async, Empty, Tabs, useAsync } from "../components/ui";
import { Icon } from "../components/Icon";
import { siteUrl } from "../lib/base";
import { GiftHistory } from "../components/GiftHistory";

type W = { coins: number; promoCoins: number; diamonds: number; frozen: boolean; diamondsEstimatedValueUsd: number };
type Pkg = { id: string; sku: string; coins: number; bonusCoins: number; priceCents: number; currency: string };
type Tx = { id: string; currency: string; amount: number; balanceAfter: number; type: string; note: string | null; createdAt: string };
type Pay = { id: string; provider: string; status: string; amountCents: number; currency: string; coinsCredited: number | null; createdAt: string };

export default function Wallet() {
  const { t, locale } = useI18n();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<"recharge" | "history" | "gifts" | "payments">(() => (params.get("tab") === "gifts" ? "gifts" : "recharge"));
  const wallet = useAsync(() => api<{ wallet: W }>("/wallet"), []);
  const pk = useAsync(() => api<{ items: Pkg[]; providers: { stripe: boolean; googlePlay: boolean; apple: boolean } }>("/wallet/packages"), []);
  const tx = useAsync(() => tab === "history" ? api<{ items: Tx[] }>("/wallet/transactions") : Promise.resolve({ items: [] as Tx[] }), [tab]);
  const pays = useAsync(() => tab === "payments" ? api<{ items: Pay[] }>("/wallet/payments") : Promise.resolve({ items: [] as Pay[] }), [tab]);
  const [buying, setBuying] = useState<string | null>(null);
  // الرصيد يُضاف فقط بعد تأكيد الخادم عبر Webhook؛ نعيد التحميل بضع مرات بعد العودة من صفحة الدفع
  useEffect(() => {
    if (params.get("payment") !== "success") return;
    const ids = [3000, 8000, 15000, 30000].map((ms) => setTimeout(() => { wallet.reload(); pays.reload(); }, ms));
    return () => ids.forEach(clearTimeout);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [err, setErr] = useState<string | null>(null);

  const buy = async (p: Pkg) => {
    setBuying(p.id); setErr(null);
    try {
      const base = siteUrl(`/wallet`);
      const r = await api<{ checkoutUrl: string }>("/wallet/recharge/stripe", { body: { packageId: p.id, successUrl: `${base}?payment=success`, cancelUrl: `${base}?payment=cancelled` } });
      location.assign(r.checkoutUrl);
    } catch (e) { setErr(errorText(e, t)); setBuying(null); }
  };
  const txLabel = (k: string) => { const v = t(`wallet.tx.${k}`); return v === `wallet.tx.${k}` ? k : v; };

  return (
    <main className="page">
      <div className="page-head"><h1 className="h2">{t("wallet.title")}</h1></div>
      {params.get("payment") === "success" && <div className="alert alert-success">{t("wallet.paymentSuccess")}</div>}
      <Async s={wallet}>{({ wallet: w }) => (
        <div className="stack">
          {w.frozen && <div className="alert alert-error">{t("wallet.frozen")}</div>}
          <div className="grid-3">
            <div className="stat"><div className="l row"><Icon name="coin" size={16} /> {t("wallet.coins")}</div><div className="v">{fmtNum(w.coins, locale)}</div></div>
            <div className="stat"><div className="l row"><Icon name="gift" size={16} /> {t("wallet.promo")}</div><div className="v">{fmtNum(w.promoCoins, locale)}</div></div>
            <div className="stat"><div className="l row"><Icon name="diamond" size={16} /> {t("wallet.diamonds")}</div><div className="v">{fmtNum(w.diamonds, locale)}</div><div className="xs faint">≈ {fmtMoney(Math.round(w.diamondsEstimatedValueUsd * 100), "USD", locale)}</div></div>
          </div>
          <p className="small muted">{t("wallet.notes")}</p>
        </div>
      )}</Async>
      <Tabs value={tab} onChange={setTab} items={[["recharge", t("wallet.recharge")], ["history", t("wallet.history")], ["gifts", t("giftLog.title")], ["payments", t("wallet.payments")]]} />
      {tab === "gifts" && <GiftHistory />}
      {tab === "recharge" && (
        <Async s={pk}>{(d) => (
          <div className="stack">
            {!d.providers.stripe && <div className="alert alert-info">{t("errors.payments_not_configured")}</div>}
            {err && <div className="alert alert-error">{err}</div>}
            {buying && !err && <div className="alert alert-info">{t("wallet.redirecting")}</div>}
            {d.items.length === 0 ? <Empty icon="coin" title={t("common.empty")} /> : (
              <div className="grid-3">{d.items.map((p) => (
                <div key={p.id} className="card stack-1" style={{ textAlign: "center" }}>
                  <Icon name="coin" size={32} />
                  <div className="h3">{fmtNum(p.coins, locale)}</div>
                  {p.bonusCoins > 0 ? <span className="badge badge-success">+{fmtNum(p.bonusCoins, locale)} {t("wallet.bonus")}</span> : <span className="xs faint">&nbsp;</span>}
                  <button className="btn btn-primary btn-sm" disabled={!d.providers.stripe || !!buying} onClick={() => buy(p)}>{fmtMoney(p.priceCents, p.currency, locale)}</button>
                </div>
              ))}</div>
            )}
            <p className="xs faint" data-testid="wallet-secure"><Icon name="shield" size={12} /> {t("idn.wallet.secure")}</p>
            <p className="xs faint">{t("wallet.storeOnly")}</p>
          </div>
        )}</Async>
      )}
      {tab === "history" && <Async s={tx}>{(d) => d.items.length === 0 ? <Empty icon="wallet" title={t("wallet.noTx")} /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>{t("common.date")}</th><th>{t("common.status")}</th><th>{t("common.total")}</th></tr></thead>
          <tbody>{d.items.map((x) => <tr key={x.id}><td className="small">{fmtDate(x.createdAt, locale)}</td><td>{txLabel(x.type)} <span className="xs faint">({t(x.currency === "coins" ? "wallet.coins" : x.currency === "diamonds" ? "wallet.diamonds" : "wallet.promo")})</span></td>
            <td dir="ltr" style={{ color: x.amount < 0 ? "var(--danger)" : "var(--success)", fontWeight: 700 }}>{x.amount > 0 ? "+" : ""}{fmtNum(x.amount, locale)}</td></tr>)}</tbody></table></div>
      )}</Async>}
      {tab === "payments" && <Async s={pays}>{(d) => d.items.length === 0 ? <Empty icon="wallet" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>{t("common.date")}</th><th>{t("common.status")}</th><th>{t("common.total")}</th><th>{t("wallet.coins")}</th></tr></thead>
          <tbody>{d.items.map((p) => <tr key={p.id}><td className="small">{fmtDate(p.createdAt, locale)}</td><td><span className={`badge ${p.status === "succeeded" ? "badge-success" : p.status === "failed" ? "badge-danger" : "badge-warning"}`}>{p.status}</span> <span className="xs faint">{p.provider}</span></td>
            <td>{fmtMoney(p.amountCents, p.currency, locale)}</td><td>{p.coinsCredited ?? "—"}</td></tr>)}</tbody></table></div>
      )}</Async>}
    </main>
  );
}
