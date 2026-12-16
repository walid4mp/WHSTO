/** أدوات مشتركة بين أقسام لوحة الإدارة */
import { useState, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { Field, Modal } from "../../components/ui";

export type Perm = string;
export type UC = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null };
export type Loc = { ar: string; en: string; fr: string };

/** نافذة تطلب سبباً إلزامياً قبل أي إجراء إداري (يُسجَّل في سجل التدقيق) */
export function useReason() {
  const [st, setSt] = useState<{ title: string; resolve: (v: string | null) => void; extra?: ReactNode } | null>(null);
  const ask = (title: string) => new Promise<string | null>((resolve) => setSt({ title, resolve }));
  const el = st ? <ReasonModal title={st.title} onDone={(v) => { st.resolve(v); setSt(null); }} /> : null;
  return { ask, el };
}
function ReasonModal({ title, onDone }: { title: string; onDone: (v: string | null) => void }) {
  const { t } = useI18n();
  const [v, setV] = useState("");
  return (
    <Modal title={title} onClose={() => onDone(null)}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (v.trim().length >= 3) onDone(v.trim()); }}>
        <Field label={t("common.reason")} hint={t("admin.reasonHint")}><textarea className="textarea" autoFocus maxLength={1000} value={v} onChange={(e) => setV(e.target.value)} /></Field>
        <button className="btn btn-primary btn-block" disabled={v.trim().length < 3}>{t("common.confirm")}</button>
      </form>
    </Modal>
  );
}

export function Head({ title, children }: { title: string; children?: ReactNode }) { return <div className="page-head"><h1 className="h2">{title}</h1>{children}</div>; }
