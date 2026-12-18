import { useState } from "react";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n, useLocalized } from "../lib/i18n";
import { fmtNum } from "../lib/format";
import { Async, Modal, useAsync, useToast } from "./ui";
import { Icon } from "./Icon";
import { stagger } from "./motion";

export type Gift = { id: string; slug: string; name: { ar: string; en: string; fr: string }; category: string; priceCoins: number; iconUrl: string; rarity: string };

/** نافذة اختيار هدية وإرسالها — الخادم يتحقق من الرصيد ويمنع التكرار بمفتاح idempotency */
export default function GiftPicker({ receiverId, liveId, postId, storyId, conversationId, voiceRoomId, gameRoomId, onClose, onSent }: { receiverId: string; liveId?: string; postId?: string; storyId?: string; conversationId?: string; voiceRoomId?: string; gameRoomId?: string; onClose: () => void; onSent?: (balance: number) => void }) {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const gifts = useAsync(() => api<{ items: Gift[] }>("/gifts"), []);
  const wallet = useAsync(() => api<{ wallet: { coins: number } }>("/wallet"), []);
  const [sel, setSel] = useState<Gift | null>(null);
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const send = async () => {
    if (!sel) return;
    setBusy(true); setErr(null);
    try {
      const r = await api<{ balance: number }>("/gifts/send", { body: { giftId: sel.id, receiverId, quantity: qty, liveId, postId, storyId, conversationId, voiceRoomId, gameRoomId, idempotencyKey: key } });
      toast(t("gifts.sent"));
      setKey(crypto.randomUUID());
      wallet.setData({ wallet: { coins: r.balance } });
      onSent?.(r.balance);
      onClose();
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  const total = sel ? sel.priceCoins * qty : 0;
  const balance = wallet.data?.wallet.coins ?? 0;
  return (
    <Modal title={t("live.gifts")} onClose={onClose}>
      <div className="stack">
        <div className="row between small"><span>{t("wallet.coins")}</span><b className="row"><Icon name="coin" size={16} /> {fmtNum(balance, locale)}</b></div>
        <Async s={gifts}>{(d) => (
          <div className="grid-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))" }}>
            {d.items.map((g, i) => (
              <button key={g.id} className={`card gift-tile appear-zoom ${sel?.id === g.id ? "selected" : ""}`} style={stagger(i)} onClick={() => setSel(g)} aria-pressed={sel?.id === g.id}>
                <img src={g.iconUrl} alt="" width={48} height={48} />
                <span className="small ellipsis">{L(g.name)}</span>
                <span className="xs row" style={{ justifyContent: "center" }}><Icon name="coin" size={12} /> {fmtNum(g.priceCoins, locale)}</span>
              </button>
            ))}
          </div>
        )}</Async>
        {sel && (
          <div className="row between">
            <div className="row">{[1, 5, 10].map((q) => <button key={q} className={`chip ${qty === q ? "active" : ""}`} onClick={() => setQty(q)}>×{q}</button>)}</div>
            <span className="small">{t("common.total")}: <b>{fmtNum(total, locale)}</b></span>
          </div>
        )}
        {err && <div className="alert alert-error">{err}</div>}
        {sel && total > balance && <div className="alert alert-info">{t("errors.insufficient_funds")} — <a href="/wallet">{t("wallet.recharge")}</a></div>}
        <button className="btn btn-primary btn-block" disabled={!sel || busy || total > balance} onClick={send}>{busy ? t("common.loading") : t("common.send")}</button>
      </div>
    </Modal>
  );
}
