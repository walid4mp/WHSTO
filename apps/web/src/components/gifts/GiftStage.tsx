/**
 * مسرح الهدايا المركزي للموقع: نظام واحد يخدم البث والغرف الصوتية وغرف الألعاب والمحادثات والمنشورات والملف الشخصي.
 * - الهدايا ذات حركة SVGA تُعرض على المسرح واحدة تلو الأخرى (الكبيرة بملء الشاشة) مع صوتها المتزامن.
 * - كل هدية تظهر أيضاً شريطاً جانبياً (المرسل ← المستلم، الاسم، العدد، القيمة)، وحتى 3 أشرطة متزامنة لعدة مرسلين.
 * - الهدايا المتتالية من المرسل نفسه وبالهدية نفسها تُدمج في شريط واحد بعدّاد (Combo) بدل إغراق الشاشة.
 * - عند تفضيل الحركة المخففة: لا حركة SVGA؛ تظهر الأيقونة مع الشريط فقط.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isReduced } from "../../lib/motion";
import { giftAsset, giftSound, loadSvga, playSvga, preloadSvga } from "../../lib/svga";
import { getSocket } from "../../lib/realtime";
import { useAuth } from "../../lib/auth";
import { useI18n, useLocalized } from "../../lib/i18n";
import { fmtNum } from "../../lib/format";
import { Avatar } from "../ui";
import { Icon } from "../Icon";
import { Burst } from "../motion";

export type GiftInfo = {
  id: string; slug: string; name: { ar: string; en: string; fr: string }; iconUrl: string; animationUrl?: string | null; animFormat?: string;
  soundUrl?: string | null; fullscreen?: boolean; durationMs?: number | null; rarity?: string; priceCoins?: number;
};
type Who = { id: string; displayName: string; username?: string; avatarUrl?: string | null } | null | undefined;
export type GiftEvent = { id: string; gift: GiftInfo; quantity: number; coins?: number; sender?: Who; receiver?: Who; receiverId?: string };
/** واجهة قديمة (أيقونة + عنوان) ما زالت مدعومة */
export type GiftFx = { icon?: string; emoji?: string; title?: string };

type Banner = { key: string; ev: GiftEvent; count: number; until: number };
type Stage = { k: number; ev: GiftEvent } | { k: number; legacy: GiftFx };

const FxCtx = createContext<{ gift: (fx: GiftFx) => void; play: (ev: GiftEvent) => void }>({ gift: () => {}, play: () => {} });
export const useFx = () => useContext(FxCtx);

const MAX_QUEUE = 6;
const BANNER_MS = 5200;
const RARE = new Set(["epic", "legendary", "mythic"]);

export function FxProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [queue, setQueue] = useState<Stage[]>([]);
  const [banners, setBanners] = useState<Banner[]>([]);
  const seen = useRef(new Set<string>());
  const n = useRef(0);

  const play = useCallback((ev: GiftEvent) => {
    // الحدث نفسه قد يصل من أكثر من مصدر (غرفة + رسالة محادثة): يُعرض مرة واحدة
    if (seen.current.has(ev.id)) return;
    seen.current.add(ev.id);
    if (seen.current.size > 300) seen.current = new Set([...seen.current].slice(-150));
    const now = Date.now();
    const comboKey = `${ev.sender?.id ?? "?"}:${ev.gift.id}:${ev.receiverId ?? ev.receiver?.id ?? ""}`;
    setBanners((bs) => {
      const live = bs.filter((b) => b.until > now);
      const same = live.find((b) => b.key === comboKey);
      if (same) return live.map((b) => (b === same ? { ...b, ev, count: b.count + ev.quantity, until: now + BANNER_MS } : b));
      return [...live, { key: comboKey, ev, count: ev.quantity, until: now + BANNER_MS }].slice(-3);
    });
    if (ev.gift.animFormat === "svga" && ev.gift.animationUrl && !isReduced()) {
      preloadSvga(ev.gift.animationUrl);
      // الطابور محدود؛ الهدايا الكبيرة لها الأولوية على الصغيرة عند الازدحام
      setQueue((q) => {
        if (q.length < MAX_QUEUE) return [...q, { k: ++n.current, ev }];
        if (!ev.gift.fullscreen) return q;
        const drop = q.findIndex((s, i) => i > 0 && "ev" in s && !s.ev.gift.fullscreen);
        return drop < 0 ? q : [...q.slice(0, drop), ...q.slice(drop + 1), { k: ++n.current, ev }];
      });
    } else if (!ev.gift.animationUrl || isReduced()) {
      setQueue((q) => (q.length >= MAX_QUEUE ? q : [...q, { k: ++n.current, legacy: { icon: giftAsset(ev.gift.iconUrl) ?? undefined } }]));
    }
  }, []);
  const gift = useCallback((fx: GiftFx) => setQueue((q) => (q.length >= 4 ? q : [...q, { k: ++n.current, legacy: fx }])), []);
  const value = useMemo(() => ({ gift, play }), [gift, play]);

  // انتهاء الأشرطة
  useEffect(() => {
    if (!banners.length) return;
    const next = Math.min(...banners.map((b) => b.until)) - Date.now();
    const t = setTimeout(() => setBanners((bs) => bs.filter((b) => b.until > Date.now())), Math.max(50, next));
    return () => clearTimeout(t);
  }, [banners]);

  // هدايا تصل للمستخدم خارج الغرف (منشور، قصة، ملف شخصي، أو محادثة تعذّر حفظ رسالتها)
  useEffect(() => {
    if (!user) return;
    const so = getSocket();
    if (!so) return;
    const on = (p: GiftEvent) => play(p);
    so.on("gift:received", on);
    return () => { so.off("gift:received", on); };
  }, [user, play]);

  const cur = queue[0];
  const done = useCallback(() => setQueue((q) => q.slice(1)), []);
  return (
    <FxCtx.Provider value={value}>
      {children}
      {cur && ("ev" in cur ? <SvgaStage key={cur.k} ev={cur.ev} onDone={done} /> : <GiftSplash key={cur.k} fx={cur.legacy} onDone={done} />)}
      {banners.length > 0 && (
        <div className="gift-banners" aria-live="polite">
          {banners.map((b) => <GiftBanner key={b.key} b={b} />)}
        </div>
      )}
    </FxCtx.Provider>
  );
}

function GiftBanner({ b }: { b: Banner }) {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const g = b.ev.gift;
  const rare = RARE.has(g.rarity ?? "");
  const coins = (g.priceCoins ?? (b.ev.coins && b.ev.quantity ? b.ev.coins / b.ev.quantity : 0)) * b.count;
  const to = b.ev.receiver?.displayName;
  return (
    <div className={`gift-banner ${rare ? `rare r-${g.rarity}` : ""}`} data-testid="gift-banner">
      <Avatar src={b.ev.sender?.avatarUrl} name={b.ev.sender?.displayName} size={36} />
      <div className="gb-text">
        <b className="ellipsis" dir="auto">{b.ev.sender?.displayName ?? ""}</b>
        <span className="xs ellipsis" dir="auto">{to ? `${t("gifts.to", { name: to })} · ` : ""}{L(g.name)}{coins > 0 ? ` · ${t("gifts.value", { n: fmtNum(coins, locale) })}` : ""}</span>
      </div>
      <img src={giftAsset(g.iconUrl) ?? ""} alt="" width={44} height={44} className="gb-icon" />
      <span className="gb-count" key={b.count}>×{b.count}</span>
    </div>
  );
}

function SvgaStage({ ev, onDone }: { ev: GiftEvent; onDone: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const [mute, setMute] = useState(giftSound.muted);
  const stopRef = useRef<() => void>(() => {});
  const full = !!ev.gift.fullscreen;
  useEffect(() => {
    let alive = true;
    // مهلة أمان: إن تأخر التحميل كثيراً لا نحجز الطابور
    const guard = setTimeout(() => { if (alive) onDone(); }, 15000);
    loadSvga(ev.gift.animationUrl!).then((l) => {
      if (!alive || !ref.current) return;
      clearTimeout(guard);
      stopRef.current = playSvga(ref.current, l, { onEnd: () => setTimeout(() => alive && onDone(), 120) });
    }).catch(() => { if (!alive) return; clearTimeout(guard); setFailed(true); setTimeout(() => alive && onDone(), 1800); });
    return () => { alive = false; clearTimeout(guard); stopRef.current(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const skip = () => { stopRef.current(); onDone(); };
  return (
    <div className={`gift-stage ${full ? "full" : ""} r-${ev.gift.rarity ?? "common"}`} data-testid="gift-stage" data-gift={ev.gift.slug}>
      {failed ? (
        <div className="gs-body"><div className="gs-stage"><Burst trigger={1} color="var(--gold)" count={12} size={7} radius={104} /><img src={giftAsset(ev.gift.iconUrl) ?? ""} alt="" /></div></div>
      ) : <canvas ref={ref} className="gift-canvas" aria-label={L(ev.gift.name)} />}
      <div className="gift-stage-tools">
        <button type="button" className="icon-btn" onClick={() => { giftSound.set(!mute); setMute(!mute); }} aria-label={mute ? t("gifts.soundOff") : t("gifts.soundOn")} title={mute ? t("gifts.soundOff") : t("gifts.soundOn")}>
          <Icon name={mute ? "volume-off" : "volume"} size={18} />
        </button>
        <button type="button" className="chip" onClick={skip}>{t("gifts.skip")}</button>
      </div>
    </div>
  );
}

function GiftSplash({ fx, onDone }: { fx: GiftFx; onDone: () => void }) {
  // نفس توقيت التطبيق: 2150ms، أو 1850ms تلاشياً بسيطاً عند الحركة المخففة
  useEffect(() => { const t = setTimeout(onDone, isReduced() ? 1850 : 2150); return () => clearTimeout(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="gift-splash" data-testid="gift-splash" aria-hidden="true">
      <div className="gs-body">
        <div className="gs-stage">
          <Burst trigger={1} color="var(--gold)" count={12} size={7} radius={104} />
          {fx.icon ? <img src={fx.icon} alt="" /> : <span className="gs-emoji">{fx.emoji ?? "🎁"}</span>}
        </div>
        {fx.title && <div className="gs-title" dir="auto">{fx.title}</div>}
      </div>
    </div>
  );
}
