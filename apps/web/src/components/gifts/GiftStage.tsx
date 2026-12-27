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
  soundUrl?: string | null; fullscreen?: boolean; durationMs?: number | null; rarity?: string; priceCoins?: number; source?: string;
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
    const fmt = ev.gift.animFormat;
    if ((fmt === "svga" || fmt === "webp") && ev.gift.animationUrl && !isReduced()) {
      if (fmt === "svga") preloadSvga(ev.gift.animationUrl); else preloadImage(giftAsset(ev.gift.animationUrl));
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
      {cur && ("ev" in cur ? (cur.ev.gift.animFormat === "webp" ? <WebpStage key={cur.k} ev={cur.ev} onDone={done} /> : <SvgaStage key={cur.k} ev={cur.ev} onDone={done} />) : <GiftSplash key={cur.k} fx={cur.legacy} onDone={done} />)}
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

const preloaded = new Map<string, Promise<void>>();
/** تحميل الصورة المتحركة مسبقاً وفك ترميزها حتى تبدأ الحركة من أول إطار دون وميض */
function preloadImage(url: string | null): Promise<void> {
  if (!url) return Promise.reject(new Error("no_url"));
  let p = preloaded.get(url);
  if (!p) {
    p = new Promise<void>((res, rej) => { const im = new Image(); im.decoding = "async"; im.onload = () => res(); im.onerror = () => rej(new Error("load_failed")); im.src = url; });
    p.catch(() => preloaded.delete(url));
    preloaded.set(url, p);
    if (preloaded.size > 40) preloaded.delete(preloaded.keys().next().value as string);
  }
  return p;
}

/**
 * مسرح هدايا WebP المتحركة (Noto وغيرها): الهدية كبيرة بدقة 512 في وسط الشاشة مع هالة ضوئية وأشعة دوّارة وجزيئات،
 * وحجمها يتكيّف مع الشاشة (أصغر ضلع)، وتظهر بقفزة ناعمة ثم تتلاشى. الكبيرة تغطي الشاشة باسم المرسل والعدد.
 */
function WebpStage({ ev, onDone }: { ev: GiftEvent; onDone: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const [ready, setReady] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const full = !!ev.gift.fullscreen;
  const url = giftAsset(ev.gift.animationUrl) ?? "";
  const dur = Math.min(Math.max(ev.gift.durationMs ?? 3000, 1800), 8000);
  useEffect(() => {
    let alive = true; const timers: ReturnType<typeof setTimeout>[] = [];
    const guard = setTimeout(() => alive && onDone(), 12000);
    preloadImage(url).then(() => {
      if (!alive) return; clearTimeout(guard); setReady(true);
      timers.push(setTimeout(() => alive && setLeaving(true), dur));
      timers.push(setTimeout(() => alive && onDone(), dur + 320));
    }).catch(() => { if (!alive) return; clearTimeout(guard); onDone(); });
    return () => { alive = false; clearTimeout(guard); timers.forEach(clearTimeout); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ready) return null;
  return (
    <div className={`gift-stage webp ${full ? "full" : ""} r-${ev.gift.rarity ?? "common"} ${leaving ? "leaving" : ""}`} data-testid="gift-stage" data-gift={ev.gift.slug} data-format="webp">
      <div className="gw-body">
        <div className="gw-glow" aria-hidden="true" />
        {full && <div className="gw-rays" aria-hidden="true" />}
        <Burst trigger={1} color={ev.gift.rarity === "legendary" || ev.gift.rarity === "mythic" ? "var(--gold)" : "var(--violet, #9B6BFF)"} count={full ? 22 : 14} size={full ? 9 : 7} radius={full ? 220 : 140} />
        <img className="gw-img" src={url} alt={L(ev.gift.name)} draggable={false} />
      </div>
      {(full || ev.quantity > 1) && (
        <div className="gw-caption" dir="auto">
          {ev.sender?.displayName && <b className="ellipsis">{ev.sender.displayName}</b>}
          <span className="ellipsis">{L(ev.gift.name)}{ev.quantity > 1 ? ` ×${ev.quantity}` : ""}</span>
        </div>
      )}
      <div className="gift-stage-tools">
        <button type="button" className="chip" onClick={() => { setLeaving(true); setTimeout(onDone, 200); }}>{t("gifts.skip")}</button>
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
