import { cloneElement, createContext, isValidElement, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { isTransientError, onReconnected } from "../lib/api";
import { Icon } from "./Icon";

export function Avatar({ src, name, size = 40, online }: { src?: string | null; name?: string; size?: number; online?: boolean }) {
  const [bad, setBad] = useState(false);
  return (
    <span className={`avatar${src && !bad ? "" : " avatar-initial"}`} style={{ width: size, height: size, fontSize: size * 0.4 }}>
      {src && !bad ? <img src={src} alt="" width={size} height={size} style={{ width: "100%", height: "100%", objectFit: "cover" }} onError={() => setBad(true)} /> : (name ?? "?").slice(0, 1).toUpperCase()}
      {online && <i className="online-dot" />}
    </span>
  );
}
export function Verified({ type }: { type?: string | null }) {
  return type ? <span style={{ color: "var(--blue)", display: "inline-flex" }} title={type}><Icon name="verified" size={16} /></span> : null;
}
/** سطر مستخدم. link=false داخل الأزرار: الرابط داخل زر غير صالح، والضغط عليه ينقل إلى الملف بدل تنفيذ الزر */
export function UserLine({ u, sub, size = 40, link = true }: { u: { username: string; displayName: string; avatarUrl?: string | null; verifiedType?: string | null; online?: boolean }; sub?: ReactNode; size?: number; link?: boolean }) {
  const body = (
    <>
      <Avatar src={u.avatarUrl} name={u.displayName} size={size} online={u.online} />
      <span className="grow">
        <span className="row bold ellipsis">{u.displayName}<Verified type={u.verifiedType} /></span>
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
