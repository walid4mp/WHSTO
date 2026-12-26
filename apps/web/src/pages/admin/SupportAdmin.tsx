import { useState } from "react";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { fmtDate } from "../../lib/format";
import { Async, Empty, Tabs, Verified, useAsync, useToast } from "../../components/ui";

type Req = { id: string; ref: string; subject: string; body: string; priority: boolean; status: string; emailed: boolean; reply: string | null; createdAt: string; user: { username: string; displayName: string; verifiedType: string | null } };

/** طلبات الدعم عبر البريد: الأولوية (الموثّقون) أولاً، والرد يُرسل إلى بريد المستخدم */
export function SupportAdmin() {
  const { t } = useI18n();
  const [status, setStatus] = useState<"open" | "answered" | "closed">("open");
  const s = useAsync(() => api<{ items: Req[] }>("/admin/support", { query: { status } }), [status]);
  return (
    <div className="stack">
      <h1 className="h2">{t("support.admin")}</h1>
      <Tabs value={status} onChange={setStatus} items={[["open", t("support.st.open")], ["answered", t("support.st.answered")], ["closed", t("support.st.closed")]]} />
      <Async s={s} empty={(d) => d.items.length === 0}>{(d) => d.items.length === 0 ? <Empty icon="mail" title={t("support.empty")} /> : (
        <div className="stack">{d.items.map((r) => <SupportItem key={r.id} r={r} onDone={s.reload} />)}</div>
      )}</Async>
    </div>
  );
}

function SupportItem({ r, onDone }: { r: Req; onDone: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [reply, setReply] = useState("");
  const [close, setClose] = useState(true);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (reply.trim().length < 2) return;
    setBusy(true);
    try { await api(`/admin/support/${r.id}/reply`, { body: { reply: reply.trim(), close } }); toast(t("common.saved")); setReply(""); onDone(); }
    catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const setSt = async (st: string) => { try { await api(`/admin/support/${r.id}/status`, { body: { status: st } }); onDone(); } catch (x) { toast(errorText(x, t)); } };
  return (
    <div className="card stack" data-testid="support-item" style={r.priority ? { borderColor: "var(--gold)" } : undefined}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <span className="row" style={{ gap: 6 }}><b dir="ltr">#{r.ref}</b> {r.priority && <span className="badge badge-gold" data-testid="support-item-priority">{t("support.prio")}</span>} <span className="bold">{r.subject}</span></span>
        <span className="row small muted" style={{ gap: 6 }}><bdi>{r.user.displayName}</bdi> <bdi dir="ltr">@{r.user.username}</bdi> <Verified type={r.user.verifiedType} /> · {fmtDate(r.createdAt, locale)}</span>
      </div>
      <p className="small" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{r.body}</p>
      {r.reply && <div className="alert alert-info small" style={{ whiteSpace: "pre-wrap" }}><b>{t("support.reply")}:</b> {r.reply}</div>}
      {r.status !== "closed" ? <>
        <textarea className="textarea" maxLength={6000} placeholder={t("support.replyPh")} value={reply} onChange={(e) => setReply(e.target.value)} data-testid="support-reply" />
        <div className="row between" style={{ flexWrap: "wrap", gap: 8 }}>
          <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={close} onChange={(e) => setClose(e.target.checked)} /> {t("support.closeAfter")}</label>
          <span className="row" style={{ gap: 6 }}>
            <button className="btn btn-ghost btn-sm" onClick={() => setSt("closed")}>{t("support.st.closed")}</button>
            <button className="btn btn-primary btn-sm" disabled={busy || reply.trim().length < 2} onClick={send} data-testid="support-send-reply">{t("support.sendReply")}</button>
          </span>
        </div>
      </> : <button className="btn btn-ghost btn-sm" style={{ justifySelf: "start" }} onClick={() => setSt("open")}>{t("support.st.open")}</button>}
    </div>
  );
}
