/** أدوات مشتركة بين أقسام لوحة الإدارة */
import { useState, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { Field, Modal } from "../../components/ui";

export type Perm = string;
export type UC = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null };
export type Loc = { ar: string; en: string; fr: string };

type ReasonOpts = { min?: number; max?: number; hint?: string; initial?: string };
/** نافذة تطلب سبباً إلزامياً قبل أي إجراء إداري (يُسجَّل في سجل التدقيق) */
export function useReason() {
  const [st, setSt] = useState<{ title: string; resolve: (v: string | null) => void; o: ReasonOpts } | null>(null);
  const ask = (title: string, o: ReasonOpts = {}) => new Promise<string | null>((resolve) => setSt({ title, resolve, o }));
  const el = st ? <ReasonModal title={st.title} {...st.o} onDone={(v) => { st.resolve(v); setSt(null); }} /> : null;
  return { ask, el };
}
function ReasonModal({ title, onDone, min = 3, max = 1000, hint, initial = "" }: ReasonOpts & { title: string; onDone: (v: string | null) => void }) {
  const { t } = useI18n();
  const [v, setV] = useState(initial);
  return (
    <Modal title={title} onClose={() => onDone(null)}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (v.trim().length >= min) onDone(v.trim()); }}>
        <Field label={t("common.reason")} hint={hint ?? t("admin.reasonHint")}><textarea className="textarea" autoFocus maxLength={max} value={v} onChange={(e) => setV(e.target.value)} /></Field>
        <button className="btn btn-primary btn-block" disabled={v.trim().length < min}>{t("common.confirm")}</button>
      </form>
    </Modal>
  );
}

export function Head({ title, children }: { title: string; children?: ReactNode }) { return <div className="page-head"><h1 className="h2">{title}</h1>{children}</div>; }
