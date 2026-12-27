import { cloneElement, createContext, isValidElement, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { BADGE_GLYPHS, SEAL_PATH, txt, typeOf, useVerificationTypes } from "../lib/verification";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { isTransientError, onReconnected } from "../lib/api";
import { Icon } from "./Icon";
import { useAvatarStatus, type AvatarStatus } from "../lib/avatarStatus";
import { requestAvatarOpen } from "../lib/avatarOpen";
import { PlanBadge } from "./PlanBadge";

/**
 * الصورة الشخصية الموحّدة (WHSTOAvatar). مع userId تعرض الحالة الحقيقية من المخزن المشترك (lib/avatarStatus):
 *  - حلقة القصة: مقطع لكل قصة نشطة، الملوّن لم يُشاهَد والرمادي شوهد؛ لا حلقة دون قصة.
 *  - حلقة «مباشر» حمراء نابضة مع شارة عندما يبث (فيديو) أو يتحدث في غرفة صوتية.
 *  - النقطة الخضراء للمتصل الآن (بحسب خصوصيته وما لم يكن بينكما حظر).
 * الأولوية البصرية: المباشر هو الحلقة الخارجية، والقصة حلقة داخلية معه (لا يُخفي أحدهما الآخر)، والنقطة تبقى دائماً
 * (تنتقل إلى الأعلى عندما تظهر شارة المباشر في الأسفل). الضغط يفتح البث أولاً ثم القصة؛ دونهما يبقى السلوك الأصلي.
 * من دون userId تبقى الصورة كما كانت تماماً (online وring يدويان).
 */
export function Avatar({ src, name, size = 40, online, userId, ring, showOnline = true, showStory = true, showLive = true, open = true, status: given }: {
  src?: string | null; name?: string; size?: number; online?: boolean;
  userId?: string | null; ring?: "story" | "seen" | null; showOnline?: boolean; showStory?: boolean; showLive?: boolean;
  /** false: لا يفتح القصة أو البث عند الضغط (داخل العارض نفسه مثلاً) */
  open?: boolean;
  /** حالة معروفة مسبقاً تُستخدم حتى يصل المخزن (مثل شريط القصص) */
  status?: Partial<Pick<AvatarStatus, "story" | "live" | "online">>;
}) {
  const { t } = useI18n();
  const [bad, setBad] = useState(false);
  const gid = useId().replace(/:/g, "");
  const live$ = useAvatarStatus(userId ?? null);
  const st = live$ ?? (given ? { userId: userId ?? "", online: given.online ?? null, story: given.story ?? null, live: given.live ?? null } : undefined);
  const isOnline = showOnline && (st ? st.online === true : !!online);
  const live = showLive ? st?.live ?? null : null;
  const story = showStory ? st?.story ?? (ring === "story" ? { total: 1, unseen: 1 } : ring === "seen" ? { total: 1, unseen: 0 } : null) : null;
  const small = size < 30;
  // سماكة الحلقات والفجوات بحسب الحجم، والصورة تصغر للداخل فلا يتغير حجم العنصر في التخطيط
  const sw = Math.max(1.5, Math.min(3.5, size * 0.055)), gap = Math.max(1, size * 0.03);
  const liveRing = !!live;
  const storyRing = !!story && !(liveRing && small);
  const rings = (liveRing ? 1 : 0) + (storyRing ? 1 : 0);
  const inset = rings ? rings * (sw + gap) : 0;
  const c = size / 2;
  const rLive = c - sw / 2;
  const rStory = liveRing ? rLive - sw - gap : c - sw / 2;
  const badge = liveRing && size >= 36;
  const segs = story ? Math.min(story.total, 12) : 0;
  const seenSegs = story ? Math.round((segs * (story.total - story.unseen)) / Math.max(1, story.total)) : 0;
  const actionable = open && !!userId && (!!live || !!story);
  const label = live ? (live.kind === "video" ? t("avatarStatus.openLive") : t("avatarStatus.openRoom")) : story ? t("avatarStatus.openStory") : undefined;
  const act = (e: { preventDefault(): void; stopPropagation(): void }) => {
    if (!actionable) return;
    const ok = live ? requestAvatarOpen({ kind: "live", path: live.kind === "video" ? `/live/${live.id}` : `/rooms/${live.id}` }) : requestAvatarOpen({ kind: "story", userId: userId! });
    if (ok) { e.preventDefault(); e.stopPropagation(); }
  };
  const img = (
    <span className={`avatar${src && !bad ? "" : " avatar-initial"}`} style={rings ? { position: "absolute", inset, width: "auto", height: "auto", fontSize: (size - inset * 2) * 0.4 } : { width: size, height: size, fontSize: size * 0.4 }}>
      {src && !bad ? <img src={src} alt="" width={size} height={size} style={{ width: "100%", height: "100%", objectFit: "cover" }} onError={() => setBad(true)} /> : (name ?? "?").slice(0, 1).toUpperCase()}
      {!rings && isOnline && <i className="online-dot" />}
    </span>
  );
  if (!rings) return userId ? <span className="av" style={{ width: size, height: size }} data-testid="avatar" data-user={userId} data-online={isOnline ? "1" : "0"} data-story="none" data-live="none">{img}</span> : img;
  const arc = (i: number) => {
    // مقاطع متساوية تبدأ من الأعلى باتجاه عقارب الساعة، مع فجوة صغيرة بينها عند تعدد القصص
    const circ = 2 * Math.PI * rStory, gapLen = segs > 1 ? Math.min(circ / segs / 3, sw * 1.6) : 0, len = circ / segs - gapLen;
    return { strokeDasharray: `${len} ${circ - len}`, strokeDashoffset: -(i * (circ / segs)) + circ / 4 - gapLen / 2 };
  };
  const dot = Math.max(8, size * 0.24);
  return (
    <span className={`av av-rings${actionable ? " av-action" : ""}`} style={{ width: size, height: size }} data-testid="avatar" data-user={userId ?? ""}
      data-online={isOnline ? "1" : "0"} data-story={story ? (story.unseen ? "unseen" : "seen") : "none"} data-story-total={story?.total ?? 0} data-story-unseen={story?.unseen ?? 0} data-live={live?.kind ?? "none"}
      {...(actionable ? { role: "button", tabIndex: 0, "aria-label": `${name ?? ""} · ${label}`, title: label, onClick: act, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") act(e); } } : {})}>
      <svg className="av-svg" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <defs>
          <linearGradient id={`g${gid}`} x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#FFB547" /><stop offset=".5" stopColor="#FF3D8B" /><stop offset="1" stopColor="#8B5CF6" /></linearGradient>
        </defs>
        {liveRing && <circle className="av-live-ring" cx={c} cy={c} r={rLive} fill="none" stroke="var(--live, #FF2D55)" strokeWidth={sw} />}
        {storyRing && Array.from({ length: segs }, (_, i) => (
          <circle key={i} cx={c} cy={c} r={rStory} fill="none" strokeWidth={sw} strokeLinecap={segs > 1 ? "round" : "butt"}
            stroke={i < seenSegs ? "var(--story-seen, #8A8F98)" : `url(#g${gid})`} style={arc(i)} className={i < seenSegs ? "av-seg seen" : "av-seg"} />
        ))}
      </svg>
      {liveRing && <span className="av-live-pulse" style={{ borderWidth: sw }} aria-hidden="true" />}
      {img}
      {badge && <span className="av-live-badge" style={{ fontSize: Math.max(8, Math.min(11, size * 0.17)) }} data-testid="avatar-live-badge">{t("avatarStatus.live")}</span>}
      {isOnline && <i className="online-dot" data-testid="avatar-online" style={{ width: dot, height: dot, ...(badge ? { bottom: "auto", top: size * 0.04 } : { bottom: size * 0.04 }), insetInlineEnd: size * 0.04 }} />}
    </span>
  );
}
/** شارة التوثيق: ختم بلون نوع التوثيق ورمزه كما تحددهما الإدارة؛ الاسم في التلميح ولقارئ الشاشة */
export function Verified({ type, size = 16 }: { type?: string | null; size?: number }) {
  const { locale } = useI18n();
  useVerificationTypes();
  if (!type) return null;
  const vt = typeOf(type);
  const color = vt?.color ?? "#3B82F6";
  const g = BADGE_GLYPHS[vt?.icon ?? "check"] ?? BADGE_GLYPHS.check;
  const name = vt ? txt(vt.name, locale) : type;
  return (
    <span className="vbadge" role="img" aria-label={name} title={name} data-testid="verified-badge" data-type={type} style={{ display: "inline-flex", flexShrink: 0 }}>
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path d={SEAL_PATH} fill={color} stroke={color} strokeWidth={1.2} strokeLinejoin="round" />
        <path d={g.d} fill={g.fill ? "#fff" : "none"} stroke="#fff" strokeWidth={g.fill ? 0.6 : 2} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
/** سطر مستخدم. link=false داخل الأزرار: الرابط داخل زر غير صالح، والضغط عليه ينقل إلى الملف بدل تنفيذ الزر */
export function UserLine({ u, sub, size = 40, link = true }: { u: { id?: string; username: string; displayName: string; avatarUrl?: string | null; verifiedType?: string | null; planKey?: string | null; online?: boolean }; sub?: ReactNode; size?: number; link?: boolean }) {
  const body = (
    <>
      <Avatar src={u.avatarUrl} name={u.displayName} size={size} online={u.online} userId={u.id} open={link} />
      <span className="grow">
        <span className="row bold ellipsis">{u.displayName}<Verified type={u.verifiedType} /><PlanBadge plan={u.planKey} /></span>
        <span className="muted small ellipsis" style={{ display: "block" }}>{sub ?? `@${u.username}`}</span>
      </span>
    </>
  );
  return link
    ? <Link to={`/u/${u.username}`} className="row-2 grow" style={{ minWidth: 0 }}>{body}</Link>
    : <span className="row-2 grow" style={{ minWidth: 0 }}>{body}</span>;
}
export const Spinner = () => <span className="spinner" role="status" aria-label="loading" />;
export function Loading({ lines = 3 }: { lines?: number }) {
  return <div className="stack" aria-busy="true">{Array.from({ length: lines }, (_, i) => <div key={i} className="card"><div className="row-2"><div className="skeleton" style={{ width: 40, height: 40, borderRadius: "50%" }} /><div className="grow stack-1"><div className="skeleton" style={{ height: 12, width: "40%" }} /><div className="skeleton" style={{ height: 12, width: "70%" }} /></div></div></div>)}</div>;
}
export function Empty({ icon = "inbox", title, sub, action }: { icon?: string; title: string; sub?: string; action?: ReactNode }) {
  return <div className="state"><span className="state-icon"><Icon name={icon} /></span><div className="state-title">{title}</div>{sub && <div className="small">{sub}</div>}{action}</div>;
}
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  return <div className="state" role="alert"><span className="state-icon" style={{ color: "var(--danger)" }}><Icon name="alert" /></span><div className="state-title">{errorText(error, t)}</div>{onRetry && <button className="btn btn-ghost btn-sm" onClick={onRetry}>{t("common.retry")}</button>}</div>;
}
/** حالة طلب غير متزامن: تحميل / خطأ / بيانات — مع إعادة المحاولة */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ loading: boolean; error: unknown; data: T | null }>({ loading: true, error: null, data: null });
  const seq = useRef(0);
  const run = useCallback(() => {
    const id = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn().then((data) => { if (id === seq.current) setState({ loading: false, error: null, data }); }, (error) => { if (id === seq.current) setState({ loading: false, error, data: null }); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { run(); }, [run]);
  // تعثّر التحميل بسبب الشبكة أو استيقاظ الخادم؟ يُعاد تلقائياً حين يعود الاتصال
  useEffect(() => (isTransientError(state.error) ? onReconnected(run) : undefined), [state.error, run]);
  return { ...state, reload: run, setData: (d: T | null | ((p: T | null) => T | null)) => setState((s) => ({ ...s, data: typeof d === "function" ? (d as (p: T | null) => T | null)(s.data) : d })) };
}
export function Async<T>({ s, children, empty, loading }: { s: { loading: boolean; error: unknown; data: T | null; reload: () => void }; children: (d: T) => ReactNode; empty?: (d: T) => boolean | undefined; loading?: ReactNode }) {
  if (s.loading && !s.data) return <>{loading ?? <Loading />}</>;
  if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />;
  if (!s.data) return null;
  if (empty?.(s.data)) return null;
  return <>{children(s.data)}</>;
}
/**
 * طبقات النوافذ المفتوحة: Esc يغلق العليا فقط، والتركيز يعود عند الإغلاق إلى العنصر الذي فتحها.
 * النافذة تُعرض في body (Portal) حتى لا تتأثر بعنصر أب متحرك أو قابل للتمرير.
 */
const layers: number[] = [];
let layerSeq = 0;
function useLayer(onClose: () => void, box: React.RefObject<HTMLElement | null>, focusFirst?: string) {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  // العنصر الذي فتح النافذة يُلتقط قبل أن يأخذ أي حقل بداخلها التركيز (autoFocus)
  const [opener] = useState(() => (typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null));
  useEffect(() => {
    const id = ++layerSeq;
    layers.push(id);
    const el = box.current;
    if (el && !el.contains(document.activeElement)) {
      // القوائم تبدأ بأول عنصر، وباقي النوافذ بإطارها
      const first = focusFirst ? el.querySelector<HTMLElement>(focusFirst) : null;
      (first ?? el).focus({ preventScroll: true });
    }
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && layers[layers.length - 1] === id) { e.preventDefault(); close.current(); } };
    window.addEventListener("keydown", k);
    return () => {
      window.removeEventListener("keydown", k);
      layers.splice(layers.indexOf(id), 1);
      if (opener && document.contains(opener) && (!document.activeElement || document.activeElement === document.body || el?.contains(document.activeElement))) opener.focus({ preventScroll: true });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  useLayer(onClose, box);
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1}>
        <div className="modal-head"><h2 className="h3">{title}</h2><button className="icon-btn" onClick={onClose} aria-label={t("common.close")}><Icon name="x" /></button></div>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** لوح سفلي (على الشاشات الصغيرة) أو نافذة صغيرة (على الكبيرة) بمحتوى حر: رأس ثابت ومحتوى قابل للتمرير */
export function Sheet({ title, onClose, children, footer, className }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; className?: string }) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  useLayer(onClose, box);
  return createPortal(
    <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`sheet${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1}>
        <div className="sheet-head"><h2 className="h3">{title}</h2><button className="icon-btn" onClick={onClose} aria-label={t("common.close")}><Icon name="x" size={20} /></button></div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export type SheetAction = { label: string; icon?: string; destructive?: boolean; onSelect: () => void };
/** قائمة إجراءات (مثل قائمة خيارات المنشور): الأسهم وHome/End للتنقل، Enter للتنفيذ، Esc للإغلاق */
export function ActionSheet({ title, actions, onClose }: { title: string; actions: SheetAction[]; onClose: () => void }) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  useLayer(onClose, box, "[role=menuitem]");
  const move = (e: React.KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const items = [...(box.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const n = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[n]?.focus();
  };
  return createPortal(
    <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet sheet-menu" role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1}>
        <div className="sheet-head"><span className="bold">{title}</span><button className="icon-btn" onClick={onClose} aria-label={t("common.close")}><Icon name="x" size={20} /></button></div>
        <div role="menu" aria-label={title} className="sheet-list" onKeyDown={move}>
          {actions.map((a, i) => (
            <button key={i} type="button" role="menuitem" className={`sheet-item${a.destructive ? " danger" : ""}`} onClick={() => { onClose(); a.onSelect(); }}>
              {a.icon && <Icon name={a.icon} size={20} />}<span className="grow ellipsis">{a.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
const ToastCtx = createContext<(msg: string) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Array<{ id: number; msg: string }>>([]);
  const push = useCallback((msg: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, msg }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 3500);
  }, []);
  return <ToastCtx.Provider value={push}>{children}<div className="toast-host" aria-live="polite">{items.map((i) => <div key={i.id} className="toast">{i.msg}</div>)}</div></ToastCtx.Provider>;
}
export const useToast = () => useContext(ToastCtx);
/** حقل نموذج: يربط العنوان بعنصر الإدخال (htmlFor/id) حتى تقرأه قارئات الشاشة ويُركَّز بالنقر على العنوان */
export function Field({ label, error, hint, children }: { label: string; error?: string | null; hint?: string; children: ReactNode }) {
  const auto = useId();
  const single = isValidElement<{ id?: string }>(children) ? children : null;
  const id = single?.props.id ?? auto;
  return (
    <div className="field">
      <label htmlFor={single ? id : undefined}>{label}</label>
      {single && !single.props.id ? cloneElement(single, { id }) : children}
      {error ? <span className="field-error" role="alert">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </div>
  );
}
export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: Array<[T, string]> }) {
  return <div className="tabs" role="tablist">{items.map(([k, l]) => <button key={k} role="tab" aria-selected={value === k} className={`tab ${value === k ? "active" : ""}`} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
