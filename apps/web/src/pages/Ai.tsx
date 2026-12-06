import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { timeAgo } from "../lib/format";
import { Async, Empty, Field, Tabs, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";

type Msg = { role: "user" | "assistant"; content: string; at?: string };

export default function Ai() {
  const { t } = useI18n();
  const status = useAsync(() => api<{ configured: boolean }>("/ai/status"), []);
  const [tab, setTab] = useState<"chat" | "studio">("chat");
  return (
    <main className="page page-wide">
      <div className="page-head"><h1 className="h2">{t("ai.title")}</h1></div>
      <Async s={status}>{(st) => !st.configured ? <Empty icon="spark" title={t("ai.notConfigured")} /> : (
        <>
          <Tabs value={tab} onChange={setTab} items={[["chat", t("ai.title")], ["studio", t("ai.studio")]]} />
          {tab === "chat" ? <Chat /> : <Studio />}
          <p className="xs faint">{t("ai.disclaimer")}</p>
        </>
      )}</Async>
    </main>
  );
}

function Chat() {
  const { t } = useI18n();
  const toast = useToast();
  const convs = useAsync(() => api<{ items: Array<{ id: string; title: string; updatedAt: string }> }>("/ai/conversations"), []);
  const [cid, setCid] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" }); }, [msgs.length, busy]);
  const open = async (id: string) => {
    setErr(null);
    try { const r = await api<{ conversation: { id: string; messages: Msg[] } }>(`/ai/conversations/${id}`); setCid(id); setMsgs(r.conversation.messages); } catch (x) { toast(errorText(x, t)); }
  };
  const del = async (id: string) => {
    if (!confirm(t("common.delete") + "؟")) return;
    await api(`/ai/conversations/${id}`, { method: "DELETE" }).catch(() => {});
    if (cid === id) { setCid(null); setMsgs([]); }
    convs.reload();
  };
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const m = text.trim(); if (!m || busy) return;
    setText(""); setErr(null); setBusy(true);
    setMsgs((x) => [...x, { role: "user", content: m }]);
    try {
      const r = await api<{ conversationId: string; reply: string }>("/ai/chat", { body: { message: m, conversationId: cid ?? undefined } });
      setMsgs((x) => [...x, { role: "assistant", content: r.reply }]);
      if (!cid) { setCid(r.conversationId); convs.reload(); }
    } catch (x) { setErr(errorText(x, t)); setMsgs((x) => x.slice(0, -1)); setText(m); } finally { setBusy(false); }
  };
  return (
    <div className="ai-layout">
      <aside className="card stack-1 ai-convs">
        <button className="btn btn-ghost btn-sm" onClick={() => { setCid(null); setMsgs([]); }}><Icon name="plus" size={16} /> {t("ai.newChat")}</button>
        <Async s={convs}>{(d) => <>{d.items.map((c) => (
          <div key={c.id} className={`navlink ${cid === c.id ? "active" : ""}`} style={{ cursor: "pointer" }} onClick={() => open(c.id)}>
            <span className="grow ellipsis small">{c.title || "…"}</span><span className="xs faint">{timeAgo(c.updatedAt, t)}</span>
            <button className="icon-btn" style={{ width: 24, height: 24 }} onClick={(e) => { e.stopPropagation(); del(c.id); }} aria-label={t("common.delete")}><Icon name="trash" size={12} /></button>
          </div>
        ))}</>}</Async>
      </aside>
      <section className="card ai-chat">
        <div ref={listRef} className="ai-msgs">
          {msgs.length === 0 && <Empty icon="spark" title={t("ai.placeholder")} />}
          {msgs.map((m, i) => <div key={i} className={`bubble ${m.role === "user" ? "mine" : "theirs"}`} style={{ whiteSpace: "pre-wrap" }}>{m.content}</div>)}
          {busy && <div className="bubble theirs"><span className="spinner" /></div>}
        </div>
        {err && <div className="alert alert-error">{err}</div>}
        <form className="row" onSubmit={send}>
          <textarea className="textarea grow" rows={2} maxLength={8000} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("ai.placeholder")} aria-label={t("ai.placeholder")}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); (e.currentTarget.form as HTMLFormElement).requestSubmit(); } }} />
          <button className="btn btn-primary" disabled={busy || !text.trim()} aria-label={t("common.send")}><Icon name="send" size={18} /></button>
        </form>
      </section>
    </div>
  );
}

function Studio() {
  const { t } = useI18n();
  const [tool, setTool] = useState<"caption" | "hashtags" | "translate" | "writing">("caption");
  const [input, setInput] = useState("");
  const [opt, setOpt] = useState("");
  const [out, setOut] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const options: Record<string, string[]> = { caption: ["casual", "professional", "funny", "inspiring", "romantic"], translate: ["ar", "en", "fr", "es", "de", "tr"], writing: ["improve", "shorten", "expand", "formal", "friendly", "fix_grammar"] };
  useEffect(() => { setOpt(options[tool]?.[0] ?? ""); setOut(null); setErr(null); }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    if (input.trim().length < 3) return setErr(t("errors.validation_error"));
    setBusy(true); setErr(null); setOut(null);
    try {
      if (tool === "caption") setOut((await api<{ caption: string }>("/ai/caption", { body: { description: input, tone: opt } })).caption);
      if (tool === "hashtags") setOut((await api<{ hashtags: string[] }>("/ai/hashtags", { body: { text: input } })).hashtags.join(" "));
      if (tool === "translate") setOut((await api<{ translation: string }>("/ai/translate", { body: { text: input, target: opt } })).translation);
      if (tool === "writing") setOut((await api<{ text: string }>("/ai/writing", { body: { text: input, instruction: opt } })).text);
    } catch (x) { setErr(errorText(x, t)); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <div className="row" style={{ flexWrap: "wrap" }}>{(["caption", "hashtags", "translate", "writing"] as const).map((k) => <button key={k} className={`chip ${tool === k ? "active" : ""}`} onClick={() => setTool(k)}>{t(`ai.${k}`)}</button>)}</div>
      <form className="card stack" onSubmit={run}>
        <Field label={t("ai.input")}><textarea className="textarea" rows={5} maxLength={5000} value={input} onChange={(e) => setInput(e.target.value)} /></Field>
        {options[tool] && <div className="row" style={{ flexWrap: "wrap" }}>{options[tool].map((o) => <button type="button" key={o} className={`chip ${opt === o ? "active" : ""}`} onClick={() => setOpt(o)}>{t(`ai.opts.${o}`)}</button>)}</div>}
        {err && <div className="alert alert-error">{err}</div>}
        <button className="btn btn-primary" disabled={busy}>{busy ? t("common.loading") : t("ai.generate")}</button>
      </form>
      {out !== null && <div className="card stack-1"><div style={{ whiteSpace: "pre-wrap" }}>{out}</div><button className="btn btn-ghost btn-sm" style={{ justifySelf: "start" }} onClick={() => navigator.clipboard?.writeText(out)}><Icon name="check" size={14} /> {t("common.copy")}</button></div>}
      <p className="xs faint">{t("ai.unavailable")}</p>
    </div>
  );
}
