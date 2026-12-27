import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { StoreApiError } from "@whsto/store-api";
import { useT } from "./lib/i18n";

export const useTitle = (s?: string) => useEffect(() => { document.title = s ? `${s} | WHSTO STORE` : "WHSTO STORE"; }, [s]);

export function Field({ label, hint, optional, children }: { label: string; hint?: ReactNode; optional?: boolean; children: (p: { id: string; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId(), { t } = useT();
  return <div className="field">
    <label htmlFor={id}>{label}{optional && <span className="opt"> ({t("c.optional")})</span>}</label>
    {children({ id, ...(hint ? { "aria-describedby": `${id}h` } : {}) })}
    {hint && <small id={`${id}h`}>{hint}</small>}
  </div>;
}
type Base = { label: string; hint?: ReactNode; optional?: boolean };
export const Input = ({ label, hint, optional, onText, ...p }: Base & { onText(v: string): void } & Omit<InputHTMLAttributes<HTMLInputElement>, "onChange">) =>
  <Field {...{ label, hint, optional }}>{(a) => <input {...p} {...a} required={!optional && p.required !== false} onChange={(e) => onText(e.target.value)} />}</Field>;
export const Area = ({ label, hint, optional, onText, ...p }: Base & { onText(v: string): void } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange">) =>
  <Field {...{ label, hint, optional }}>{(a) => <textarea rows={4} {...p} {...a} onChange={(e) => onText(e.target.value)} />}</Field>;
export const Select = ({ label, hint, optional, onText, children, ...p }: Base & { onText(v: string): void } & Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange">) =>
  <Field {...{ label, hint, optional }}>{(a) => <select {...p} {...a} required={!optional && p.required !== false} onChange={(e) => onText(e.target.value)}>{children}</select>}</Field>;
export const Check = ({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange(v: boolean): void; disabled?: boolean }) => {
  const id = useId();
  return <div className="check"><input id={id} type="checkbox" checked={checked} disabled={disabled} aria-describedby={hint ? `${id}h` : undefined} onChange={(e) => onChange(e.target.checked)} /><label htmlFor={id}>{label}</label>{hint && <small id={`${id}h`}>{hint}</small>}</div>;
};

export const ErrorNote = ({ error }: { error: unknown }) => {
  const { err, t } = useT();
  if (!error) return null;
  return <p className="note bad" role="alert">{err(error)}{error instanceof StoreApiError && error.code === "contact_not_verified" && <> <Link to="/verify">{t("auth.verify")}</Link></>}</p>;
};
export const Submit = ({ busy, children, ...p }: { busy: boolean; children: ReactNode; className?: string; disabled?: boolean }) => <button type="submit" className="btn main" {...p} disabled={busy || p.disabled} aria-busy={busy}>{children}</button>;
export const onSubmit = (f: () => unknown) => (e: FormEvent) => { e.preventDefault(); e.stopPropagation(); void f(); };

/** حالة تحميل قسم كامل: انتظار أو خطأ مع إعادة المحاولة */
export function Load<T>({ of, children }: { of: { data?: T; error?: unknown; reload(): unknown }; children: (d: T) => ReactNode }) {
  const { t, err } = useT();
  if (of.data !== undefined) return <>{children(of.data)}</>;
  if (of.error) return <div className="empty" role="alert"><p>{err(of.error)}</p><button className="btn" onClick={() => void of.reload()}>{t("c.retry")}</button></div>;
  return <div className="loading" role="status"><span className="sr">{t("c.loading")}</span></div>;
}
export function More({ of }: { of: { data?: { nextCursor: string | null }; more(): unknown; busy: boolean; moreError: unknown } }) {
  const { t } = useT();
  return <>{!!of.moreError && <ErrorNote error={of.moreError} />}{of.data?.nextCursor && <p className="more"><button className="btn" disabled={of.busy} onClick={() => void of.more()}>{t("c.more")}</button></p>}</>;
}

/** خارج الصفحة في DOM: قد تُفتح من داخل نموذج آخر */
export function Dialog({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  const r = useRef<HTMLDialogElement>(null), { t } = useT(), id = useId();
  useEffect(() => { const d = r.current!; if (!d.open) d.showModal(); }, []);
  return createPortal(<dialog ref={r} aria-labelledby={id} onClose={onClose} onClick={(e) => { if (e.target === r.current) r.current?.close(); }}>
    <div className="dlg"><header><h2 id={id}>{title}</h2><button type="button" className="icon" aria-label={t("c.close")} onClick={() => r.current?.close()}><Icon name="x" /></button></header>{children}</div>
  </dialog>, document.body);
}

const Toasts = createContext<(s: string) => void>(() => {});
export const useToast = () => useContext(Toasts);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [m, set] = useState<{ s: string; n: number }>(), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback((s: string) => { clearTimeout(timer.current); set((p) => ({ s, n: (p?.n ?? 0) + 1 })); timer.current = setTimeout(() => set(undefined), 4000); }, []);
  return <Toasts.Provider value={show}>{children}<div className="toasts" role="status">{m && <p key={m.n}>{m.s}</p>}</div></Toasts.Provider>;
}

const PATHS = {
  heart: "M12 20s-7.500-4.600-7.500-10.200A4.300 4.300 0 0 1 12 7a4.300 4.300 0 0 1 7.500 2.800C19.500 15.400 12 20 12 20Z", copy: "M9 9h11v11H9zM15 9V4H4v11h5", tag: "M4 4h8l8 8-8 8-8-8zM8 8h.01", qr: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M20 18v2h-2M14 20h.01", next: "M9 5l7 7-7 7", filter: "M4 7h10M18 7h2M4 17h2M10 17h10M16 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5ZM8 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5", truck: "M3 6h11v10H3zM14 9.500h4l3 3.500v3h-7zM7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4", cash: "M3 6.500h18v11H3zM12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5M6 12h.01M18 12h.01", trash: "M5 7h14M9.500 7V4.500h5V7M7 7l1 13h8l1-13", box: "M4 8l8-4 8 4v8l-8 4-8-4V8Zm0 0 8 4 8-4M12 12v8", grid: "M4 4h6.500v6.500H4zM13.500 4H20v6.500h-6.500zM4 13.500h6.500V20H4zM13.500 13.500H20V20h-6.500z",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm4.8-1.7L20 20", bell: "M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Zm4 4.5h4", user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7.5 8a7.5 7.5 0 0 1 15 0",
  cart: "M3 4h2.5l2.3 11h10L20.5 7.5H6.3M9 19.5h.01M17 19.5h.01",
  pin: "M12 21s7-6.2 7-11.5a7 7 0 1 0-14 0C5 14.8 12 21 12 21Zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5", target: "M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM12 2.5v3.5M12 18v3.5M2.5 12H6M18 12h3.5", chat: "M4 5h16v11.5H10.5L6 20.5v-4H4z", share: "M12 15V3.5M8 7l4-3.5L16 7M5 12v8.5h14V12", down: "m6 9.5 6 6 6-6",
  shop: "M4 9.5 5.5 4h13L20 9.5M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0M5.5 12.5V20h13v-7.5M10 20v-4.5h4V20", x: "m6 6 12 12M18 6 6 18", plus: "M12 5v14M5 12h14", image: "M4 5h16v14H4zM4 16l5-5 4 4 2.5-2.5L20 17M15.5 9.5h.01",
} as const;
export const Icon = ({ name, path }: { name?: keyof typeof PATHS; /** رسم من خارج القائمة */ path?: string }) => <svg className={name === "next" ? "ic flip" : "ic"} viewBox="0 0 24 24" aria-hidden="true"><path d={path ?? PATHS[name!]} /></svg>;
