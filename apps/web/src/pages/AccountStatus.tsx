import { useState } from "react";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { fmtDate } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { Async, Modal, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";

type Item = {
  id: string; action: "warn" | "remove_content" | "limit" | "suspend" | "ban"; reason: string | null; note: string | null; targetType: string | null; until: string | null; createdAt: string;
  reversed: boolean; canAppeal: boolean; appeal: { status: "none" | "pending" | "accepted" | "rejected"; text: string | null; note: string | null };
};
type Status = { state: "good" | "warned" | "limited"; limitedUntil: string | null; limitedReason: string | null; strikes: number; items: Item[] };

/** حالة حسابي: القرارات الإشرافية على حسابي ومحتواي، مع الاستئناف */
export default function AccountStatus() {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<Status>("/me/moderation"), []);
  const [appealing, setAppealing] = useState<Item | null>(null);
  return (
    <main className="container stack" style={{ maxWidth: 680 }} data-testid="account-status">
      <h1 className="h2">{t("safety.status.title")}</h1>
      <Async s={s}>{(d) => (<>
        <div className="card stack-1" data-testid={`status-${d.state}`}>
          <div className="row" style={{ gap: 8 }}>
            <Icon name={d.state === "good" ? "check" : "shield"} size={22} />
            <b>{d.state === "limited" && d.limitedUntil ? t("safety.status.limited", { date: fmtDate(d.limitedUntil, locale) }) : t(`safety.status.${d.state}`)}</b>
          </div>
          {d.state === "limited" && <span className="small muted">{t("safety.status.limitedHint")}</span>}
          {d.limitedReason && <span className="small">{t("safety.reasonL")}: <span dir="auto">{d.limitedReason}</span></span>}
          <span className="small muted">{t("safety.status.strikes", { n: d.strikes })}</span>
        </div>
        {d.items.length === 0 ? <div className="card small muted">{t("safety.status.none")}</div> : d.items.map((it) => (
          <div key={it.id} className="card stack-1" data-testid="mod-item">
            <div className="row between">
              <b>{t(`safety.action.${it.action}`)}{it.targetType ? ` · ${t(`safety.target.${it.targetType}`)}` : ""}</b>
              <span className="faint small">{fmtDate(it.createdAt, locale)}</span>
            </div>
            {it.reason && <span className="small">{t("safety.reasonL")}: {t(`report.reasons.${it.reason}`)}</span>}
            {it.note && <span className="small">{t("safety.noteL")}: <span dir="auto">{it.note}</span></span>}
            {it.until && !it.reversed && <span className="small muted">{t("safety.until", { date: fmtDate(it.until, locale) })}</span>}
            {(it.reversed || it.appeal.status !== "none") && <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              {it.reversed && <span className="badge badge-success">{t("safety.reversed")}</span>}
              {it.appeal.status !== "none" && <span className={`badge${it.appeal.status === "accepted" ? " badge-success" : it.appeal.status === "pending" ? " badge-gold" : ""}`} data-testid="appeal-status">{t(`safety.appealStatus.${it.appeal.status}`)}</span>}
            </div>}
            {it.appeal.note && it.appeal.status !== "pending" && <span className="small muted" dir="auto">{it.appeal.note}</span>}
            {it.canAppeal && <div className="row"><button className="btn btn-sm btn-primary" data-testid="appeal-open" onClick={() => setAppealing(it)}>{t("safety.appeal")}</button></div>}
          </div>
        ))}
      </>)}</Async>
      {appealing && <AppealForm path={`/me/moderation/${appealing.id}/appeal`} onClose={() => setAppealing(null)} onSent={() => { setAppealing(null); s.reload(); }} />}
    </main>
  );
}

/** نموذج الاستئناف: من صفحة حالة الحساب، أو (مع بيانات الدخول) من صفحة الدخول للحساب الموقوف */
export function AppealForm({ path, credentials, onClose, onSent }: { path: string; credentials?: boolean; onClose: () => void; onSent: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [text, setText] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      await api(path, { body: { text: text.trim(), ...(credentials ? { identifier: identifier.trim(), password } : {}) } });
      toast(t("safety.appealSent")); onSent();
    } catch (x) { setErr(errorText(x, t)); } finally { setBusy(false); }
  };
  return (
    <Modal title={t(credentials ? "safety.loginAppealTitle" : "safety.appeal")} onClose={onClose}>
      <form className="stack-1" onSubmit={send} data-testid="appeal-form">
        {credentials && <>
          <span className="small muted">{t("safety.loginAppealHint")}</span>
          <input className="input" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder={t("auth.identifier")} required dir="ltr" />
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t("auth.password")} required dir="ltr" />
        </>}
        <textarea className="input" rows={5} minLength={10} maxLength={2000} required value={text} onChange={(e) => setText(e.target.value)} placeholder={t("safety.appealText")} dir="auto" data-testid="appeal-text" />
        {err && <div className="small" role="alert" style={{ color: "var(--danger)" }}>{err}</div>}
        <button className="btn btn-primary" disabled={busy || text.trim().length < 10} data-testid="appeal-send">{t("safety.appealSend")}</button>
      </form>
    </Modal>
  );
}
