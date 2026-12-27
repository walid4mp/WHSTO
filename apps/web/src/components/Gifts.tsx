import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n, useLocalized } from "../lib/i18n";
import { fmtNum } from "../lib/format";
import { useAuth } from "../lib/auth";
import { giftAsset, loadSvga, playSvga, preloadSvga } from "../lib/svga";
import { isReduced } from "../lib/motion";
import { Async, Modal, useAsync, useToast } from "./ui";
import { Icon } from "./Icon";
import { stagger, useFx } from "./motion";
import type { GiftInfo } from "./gifts/GiftStage";
import { ROUTE_BASE } from "../lib/base";

export type Gift = GiftInfo & { category: string; priceCoins: number; rarity: string };

const RARITY_ORDER = ["common", "rare", "epic", "legendary", "mythic"];

/** معاينة حية صامتة للهدية المختارة داخل القائمة */
function GiftPreview({ g }: { g: Gift }) {
  const { t } = useI18n();
  const ref = useRef<HTMLCanvasElement>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    if (!g.animationUrl || g.animFormat !== "svga" || isReduced()) return;
    let stop = () => {}, alive = true;
    setErr(false);
    loadSvga(g.animationUrl).then((l) => { if (alive && ref.current) stop = playSvga(ref.current, l, { loop: true, sound: false }); }).catch(() => alive && setErr(true));
    return () => { alive = false; stop(); };
  }, [g.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (g.animationUrl && g.animFormat === "webp" && !isReduced())
    return <div className="gift-preview webp" data-testid="gift-preview"><img src={giftAsset(g.animationUrl) ?? ""} alt={t("gifts.preview")} /></div>;
  if (!g.animationUrl || g.animFormat !== "svga" || isReduced()) return null;
  return (
    <div className="gift-preview" data-testid="gift-preview">
      {err ? <span className="small muted">{t("gifts.loadFailed")}</span> : <canvas ref={ref} aria-label={t("gifts.preview")} />}
    </div>
  );
}

/**
 * نافذة اختيار هدية وإرسالها — نفس المكوّن في البث والغرف والألعاب والمحادثات والمنشورات والقصص والملف الشخصي.
 * الخادم يتحقق من الرصيد والسياق ويمنع التكرار بمفتاح idempotency؛ المرسل يرى التأثير فوراً،
 * والحاضرون يرونه عبر حدث الغرفة (يُعرض مرة واحدة بفضل معرّف المعاملة).
 */
export default function GiftPicker({ receiverId, receiverName, liveId, postId, storyId, conversationId, voiceRoomId, gameRoomId, onClose, onSent }: { receiverId: string; receiverName?: string; liveId?: string; postId?: string; storyId?: string; conversationId?: string; voiceRoomId?: string; gameRoomId?: string; onClose: () => void; onSent?: (balance: number) => void }) {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const fx = useFx();
  const { user } = useAuth();
  const gifts = useAsync(() => api<{ items: Gift[] }>("/gifts"), []);
  const wallet = useAsync(() => api<{ wallet: { coins: number } }>("/wallet"), []);
  const [sel, setSel] = useState<Gift | null>(null);
  const [cat, setCat] = useState("all");
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const cats = useMemo(() => ["all", ...new Set((gifts.data?.items ?? []).map((g) => g.category))], [gifts.data]);
  const pick = (g: Gift) => { setSel(g); setErr(null); if (g.animFormat === "svga") preloadSvga(g.animationUrl); if (g.fullscreen) setQty(1); };
  const send = async () => {
    if (!sel) return;
    setBusy(true); setErr(null);
    try {
      const r = await api<{ balance: number; transaction: { id: string } }>("/gifts/send", { body: { giftId: sel.id, receiverId, quantity: qty, liveId, postId, storyId, conversationId, voiceRoomId, gameRoomId, idempotencyKey: key } });
      // الهدايا المتحركة تؤكد الإرسال بالمسرح نفسه؛ الرسالة تُغني عنها الهدايا البسيطة فقط (وتغطي اسم المرسل)
      if (!sel.animationUrl || isReduced()) toast(t("gifts.sent"));
      setKey(crypto.randomUUID());
      wallet.setData({ wallet: { coins: r.balance } });
      fx.play({ id: r.transaction.id, gift: sel, quantity: qty, coins: sel.priceCoins * qty, sender: user ? { id: user.id, displayName: user.displayName, avatarUrl: user.avatarUrl } : undefined, receiver: receiverName ? { id: receiverId, displayName: receiverName } : undefined, receiverId });
      onSent?.(r.balance);
      onClose();
    } catch (e) { setErr(errorText(e, t)); setKey(crypto.randomUUID()); } finally { setBusy(false); }
  };
  const total = sel ? sel.priceCoins * qty : 0;
  const balance = wallet.data?.wallet.coins ?? 0;
  return (
    <Modal title={t("gifts.title")} onClose={onClose}>
      <div className="stack">
        <div className="row between small"><span>{t("wallet.coins")}</span><b className="row"><Icon name="coin" size={16} /> {fmtNum(balance, locale)}</b></div>
        {cats.length > 2 && (
          <div className="row gift-cats" role="tablist">
            {cats.map((c) => <button key={c} role="tab" aria-selected={cat === c} className={`chip ${cat === c ? "active" : ""}`} onClick={() => setCat(c)}>{c === "all" ? t("gifts.all") : t(`gifts.cat.${c}`)}</button>)}
          </div>
        )}
        <Async s={gifts}>{(d) => (
          <div className="grid-3 gift-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))" }}>
            {d.items.filter((g) => cat === "all" || g.category === cat).map((g, i) => (
              <button key={g.id} data-testid={`gift-${g.slug}`} className={`card gift-tile appear-zoom r-${g.rarity} ${sel?.id === g.id ? "selected" : ""}`} style={stagger(i)} onClick={() => pick(g)} aria-pressed={sel?.id === g.id}>
                {RARITY_ORDER.indexOf(g.rarity) >= 2 && <span className={`gift-rarity r-${g.rarity}`}>{t(`gifts.rarity.${g.rarity}`)}</span>}
                <img src={giftAsset(g.iconUrl) ?? ""} alt="" width={52} height={52} loading="lazy" />
                <span className="small ellipsis">{L(g.name)}</span>
                <span className="xs row" style={{ justifyContent: "center" }}><Icon name="coin" size={12} /> {fmtNum(g.priceCoins, locale)}</span>
              </button>
            ))}
          </div>
        )}</Async>
        {sel && <GiftPreview g={sel} />}
        {gifts.data?.items.some((g) => g.source === "noto") && <div className="xs faint" style={{ textAlign: "center" }} data-testid="gift-credit">{t("gifts.credit")}</div>}
        {sel && (
          <div className="row between">
            <div className="row">{(sel.fullscreen ? [1] : [1, 5, 10]).map((q) => <button key={q} className={`chip ${qty === q ? "active" : ""}`} onClick={() => setQty(q)}>×{q}</button>)}</div>
            <span className="small">{t("common.total")}: <b>{fmtNum(total, locale)}</b></span>
          </div>
        )}
        {err && <div className="alert alert-error">{err}</div>}
        {sel && total > balance && <div className="alert alert-info">{t("errors.insufficient_funds")} — <a href={`${ROUTE_BASE}/wallet`}>{t("wallet.recharge")}</a></div>}
        <button className="btn btn-primary btn-block" data-testid="gift-send" disabled={!sel || busy || total > balance} onClick={send}>{busy ? t("common.loading") : t("common.send")}</button>
      </div>
    </Modal>
  );
}
