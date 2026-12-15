import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, upload } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { fmtDay } from "../lib/format";
import { Async, Empty, ErrorState, Field, Modal, UserLine, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import { waitReady } from "../components/Composer";

type U = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null };
type Rel = { id: string; status: "pending" | "active"; since: string | null; partner: U; incoming: boolean; conversationId: string | null; memoriesCount: number; myPublicConsent: boolean; partnerPublicConsent: boolean; daysTogether: number | null };
type Memory = { id: string; title: string; note: string; happenedOn: string; kind: string; media: { urls: Record<string, string> } | null };

export default function Love() {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Rel[] }>("/love"), []);
  const [asking, setAsking] = useState(false);
  const act = async (id: string, action: "accept" | "decline" | "end" | "cancel") => {
    if (action === "end" && !confirm(t("love.end") + "؟")) return;
    try { await api(`/love/${id}/${action}`, { body: {} }); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const adultsOnly = (s.error as { code?: string } | null)?.code === "adults_only";
  const active = s.data?.items.find((r) => r.status === "active");
  return (
    <main className="page">
      <div className="love-hero card">
        <Icon name="heart" size={32} fill />
        <h1 className="h2">{t("love.title")}</h1>
        <p className="small muted">{t("love.intro")}</p>
      </div>
      {adultsOnly ? <Empty icon="lock" title={t("love.adultsOnly")} /> : s.error ? <ErrorState error={s.error} onRetry={s.reload} /> : (
        <Async s={s}>{(d) => (
          <div className="stack">
            {d.items.filter((r) => r.status === "pending").map((r) => (
              <div key={r.id} className="card row between">
                <UserLine u={r.partner} sub={r.incoming ? t("love.incoming") : t("love.outgoing")} />
                <div className="row">{r.incoming ? <><button className="btn btn-primary btn-sm" onClick={() => act(r.id, "accept")}>{t("games.accept")}</button><button className="btn btn-ghost btn-sm" onClick={() => act(r.id, "decline")}>{t("admin.reject")}</button></>
                  : <button className="btn btn-ghost btn-sm" onClick={() => act(r.id, "cancel")}>{t("common.cancel")}</button>}</div>
              </div>
            ))}
            {active ? <Relationship r={active} onChange={s.reload} onEnd={() => act(active.id, "end")} /> : (
              <Empty icon="heart" title={t("love.none")} sub={t("love.requestHint")} action={<button className="btn btn-primary btn-sm" onClick={() => setAsking(true)}>{t("love.request")}</button>} />
            )}
          </div>
        )}</Async>
      )}
      {asking && <AskModal onClose={() => setAsking(false)} onDone={() => { setAsking(false); s.reload(); }} />}
    </main>
  );
}

function AskModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<U[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) { setItems([]); return; }
    const c = new AbortController();
    const h = setTimeout(() => api<{ items: U[] }>("/search/users", { query: { q: q.trim(), limit: "8" }, signal: c.signal }).then((r) => setItems(r.items), () => {}), 250);
    return () => { clearTimeout(h); c.abort(); };
  }, [q]);
  const send = async (u: U) => {
    setErr(null);
    try { await api("/love/requests", { body: { userId: u.id } }); onDone(); } catch (x) { setErr(errorText(x, t)); }
  };
  return (
    <Modal title={t("love.request")} onClose={onClose}>
      <div className="stack">
        <p className="small muted">{t("love.requestHint")}</p>
        <Field label={t("games.opponent")}><input className="input" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></Field>
        {err && <div className="alert alert-error">{err}</div>}
        {items.map((u) => <button key={u.id} className="card row between" style={{ cursor: "pointer", color: "inherit", textAlign: "start" }} onClick={() => send(u)}><UserLine u={u} size={32} link={false} /><Icon name="heart" size={18} /></button>)}
      </div>
    </Modal>
  );
}

function Relationship({ r, onChange, onEnd }: { r: Rel; onChange: () => void; onEnd: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const mem = useAsync(() => api<{ items: Memory[] }>(`/love/${r.id}/memories`), [r.id]);
  const [adding, setAdding] = useState(false);
  const patch = async (b: object) => { try { await api(`/love/${r.id}`, { method: "PATCH", body: b }); onChange(); } catch (x) { toast(errorText(x, t)); } };
  const del = async (id: string) => { if (!confirm(t("common.delete") + "؟")) return; try { await api(`/love/${r.id}/memories/${id}`, { method: "DELETE" }); mem.reload(); } catch (x) { toast(errorText(x, t)); } };
  return (
    <div className="stack">
      <div className="card stack-1" style={{ textAlign: "center" }}>
        <UserLine u={r.partner} size={56} />
        {r.daysTogether !== null && <div className="h1 grad-text">{r.daysTogether}</div>}
        <div className="small muted">{r.since ? `${t("love.since")} ${fmtDay(r.since, locale)}` : t("love.setSince")}</div>
        <div className="row" style={{ justifyContent: "center" }}>
          <input type="date" className="input" style={{ maxWidth: 200 }} max={new Date().toISOString().slice(0, 10)} defaultValue={r.since ?? ""} onChange={(e) => e.target.value && patch({ since: e.target.value })} aria-label={t("love.since")} />
          {r.conversationId && <Link className="btn btn-ghost btn-sm" to={`/messages/${r.conversationId}`}><Icon name="chat" size={16} /></Link>}
        </div>
        <label className="row between small" style={{ textAlign: "start" }}><span>{t("love.consent")}{r.myPublicConsent && !r.partnerPublicConsent && <span className="xs faint"> — {t("love.waitingPartner")}</span>}</span><input type="checkbox" className="switch" checked={r.myPublicConsent} onChange={(e) => patch({ showPublicly: e.target.checked })} /></label>
      </div>
      <div className="page-head"><h2 className="h3">{t("love.memories")}</h2><button className="btn btn-ghost btn-sm" onClick={() => setAdding(true)}><Icon name="plus" size={16} /> {t("common.create")}</button></div>
      <Async s={mem}>{(d) => d.items.length === 0 ? <Empty icon="heart" title={t("common.empty")} /> : (
        <div className="grid-2">{d.items.map((m) => (
          <div key={m.id} className="card stack-1">
            {m.media && <img src={m.media.urls.md ?? Object.values(m.media.urls)[0]} alt="" style={{ width: "100%", borderRadius: 12, aspectRatio: "4/3", objectFit: "cover" }} />}
            <div className="row between"><b className="small">{m.title}</b><button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => del(m.id)} aria-label={t("common.delete")}><Icon name="trash" size={14} /></button></div>
            {m.note && <p className="small muted">{m.note}</p>}
            <span className="xs faint">{fmtDay(m.happenedOn, locale)}</span>
          </div>
        ))}</div>
      )}</Async>
      <button className="btn btn-danger btn-sm" style={{ justifySelf: "start" }} onClick={onEnd}>{t("love.end")}</button>
      {adding && <AddMemory relId={r.id} onClose={() => setAdding(false)} onDone={() => { setAdding(false); mem.reload(); }} />}
    </div>
  );
}

function AddMemory({ relId, onClose, onDone }: { relId: string; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const [f, setF] = useState({ title: "", note: "", happenedOn: new Date().toISOString().slice(0, 10) });
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) return setErr(t("common.required"));
    setBusy(true); setErr(null);
    try {
      let mediaId: string | undefined;
      if (file) { const m = await upload(file, { purpose: "love", private: "true" }); await waitReady(m.media.id); mediaId = m.media.id; }
      await api(`/love/${relId}/memories`, { body: { ...f, title: f.title.trim(), mediaId, kind: "memory" } });
      onDone();
    } catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  return (
    <Modal title={t("love.memories")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label={t("love.memoryTitle")}><input className="input" maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label={t("common.date")}><input type="date" className="input" value={f.happenedOn} onChange={(e) => setF({ ...f, happenedOn: e.target.value })} /></Field>
        <Field label={t("communities.description")}><textarea className="textarea" maxLength={2000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <Field label={t("love.photo")} hint={t("common.optional")}><input type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
        {err && <div className="alert alert-error">{err}</div>}
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? t("common.loading") : t("common.save")}</button>
      </form>
    </Modal>
  );
}
