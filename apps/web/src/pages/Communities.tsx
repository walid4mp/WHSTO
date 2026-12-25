import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { fmtNum, timeAgo } from "../lib/format";
import { getSocket } from "../lib/realtime";
import { Async, Avatar, Empty, ErrorState, Field, Loading, Modal, Tabs, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import RtcRoom from "../components/RtcRoom";
import { RichText } from "../components/Post";
import { siteUrl } from "../lib/base";

type Community = { id: string; name: string; slug: string; description?: string; iconUrl: string | null; isPrivate: boolean; memberCount: number };
type Channel = { id: string; name: string; type: "text" | "voice" | "video" | "stage" | "announcement"; topic: string | null; category: string | null; voice: string[] };
type Detail = { community: Community; channels?: Channel[]; membership: { status: string | null; isOwner?: boolean; permissions?: string[] } | null };
type Msg = { id: string; body: string | null; createdAt: string; author: { id: string; username: string; displayName: string; avatarUrl: string | null }; media?: { urls?: Record<string, string> } | null };

const chIcon = (t: Channel["type"]) => t === "text" ? "hash" : t === "announcement" ? "megaphone" : t === "video" ? "video" : t === "stage" ? "live" : "mic";

export default function Communities() {
  const { t, locale } = useI18n();
  const nav = useNavigate();
  const [tab, setTab] = useState<"discover" | "mine">("discover");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const s = useAsync(() => api<{ items: Community[] }>("/communities", { query: tab === "mine" ? { mine: "true" } : { q: query || undefined } }), [tab, query]);
  return (
    <main className="page page-wide">
      <div className="page-head"><h1 className="h2">{t("communities.title")}</h1><button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}><Icon name="plus" size={18} /> {t("communities.create")}</button></div>
      <Tabs value={tab} onChange={setTab} items={[["discover", t("communities.discover")], ["mine", t("communities.mine")]]} />
      {tab === "discover" && <form className="row" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}><input className="input grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("common.search")} aria-label={t("common.search")} /><button className="btn btn-ghost">{t("common.search")}</button></form>}
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="users" title={t("communities.empty")} /> : (
        <div className="grid-2">{d.items.map((c) => (
          <Link key={c.id} to={`/c/${c.slug}`} className="card stack-1" style={{ color: "inherit" }}>
            <div className="row-2"><Avatar src={c.iconUrl} name={c.name} size={48} /><div className="grow"><b className="ellipsis">{c.name}</b><div className="xs muted">{fmtNum(c.memberCount, locale)} {t("communities.members")} {c.isPrivate && <Icon name="lock" size={12} />}</div></div></div>
            {c.description && <p className="small muted ellipsis">{c.description}</p>}
          </Link>
        ))}</div>
      )}</Async>
      {open && <CreateCommunity onClose={() => setOpen(false)} onCreated={(slug) => nav(`/c/${slug}`)} />}
    </main>
  );
}

function CreateCommunity({ onClose, onCreated }: { onClose: () => void; onCreated: (slug: string) => void }) {
  const { t } = useI18n();
  const [f, setF] = useState({ name: "", slug: "", description: "", isPrivate: false, template: "social" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const slugOk = /^[a-z0-9-]{3,48}$/.test(f.slug);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (f.name.trim().length < 2 || !slugOk) return setErr(t("errors.validation_error"));
    setBusy(true); setErr(null);
    try { const r = await api<{ community: Community }>("/communities", { body: { ...f, name: f.name.trim() } }); onCreated(r.community.slug); }
    catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  return (
    <Modal title={t("communities.create")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label={t("communities.name")}><input className="input" maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, slug: f.slug || "" })} /></Field>
        <Field label={t("communities.slug")} error={f.slug && !slugOk ? t("communities.slugHint") : null} hint={t("communities.slugHint")}><input className="input" dir="ltr" maxLength={48} value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase() })} /></Field>
        <Field label={t("communities.description")}><textarea className="textarea" maxLength={1000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label={t("communities.template")}><div className="row" style={{ flexWrap: "wrap" }}>{["social", "gaming", "study", "creators"].map((k) => <button type="button" key={k} className={`chip ${f.template === k ? "active" : ""}`} onClick={() => setF({ ...f, template: k })}>{t(`communities.templates.${k}`)}</button>)}</div></Field>
        <label className="row between"><span>{t("communities.privateC")}</span><input type="checkbox" className="switch" checked={f.isPrivate} onChange={(e) => setF({ ...f, isPrivate: e.target.checked })} /></label>
        {err && <div className="alert alert-error">{err}</div>}
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? t("common.loading") : t("common.create")}</button>
      </form>
    </Modal>
  );
}

export function CommunityView() {
  const { id = "", channelId } = useParams();
  const { t, locale } = useI18n();
  const nav = useNavigate();
  const toast = useToast();
  const s = useAsync(() => api<Detail>(`/communities/${id}`), [id]);
  const [busy, setBusy] = useState(false);
  const d = s.data;
  const isMember = d?.membership?.status === "member" || d?.membership?.isOwner;
  const channels = d?.channels ?? [];
  const current = channels.find((c) => c.id === channelId) ?? channels.find((c) => c.type === "text") ?? channels[0];

  const join = async () => {
    if (!d) return;
    setBusy(true);
    try { const r = await api<{ status: string }>(`/communities/${d.community.id}/join`, { body: {} }); if (r.status === "pending") toast(t("communities.pending")); s.reload(); }
    catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const leave = async () => {
    if (!d || !confirm(t("communities.leave") + "؟")) return;
    try { await api(`/communities/${d.community.id}/leave`, { body: {} }); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const invite = async () => {
    if (!d) return;
    try {
      const r = await api<{ invite: { code: string } }>(`/communities/${d.community.id}/invites`, { body: {} });
      const url = siteUrl(`/invite/${r.invite.code}`);
      await navigator.clipboard?.writeText(url).catch(() => {});
      toast(`${t("communities.inviteCreated")}: ${url}`);
    } catch (x) { toast(errorText(x, t)); }
  };

  if (s.loading && !d) return <main className="page"><Loading /></main>;
  if (s.error) return <main className="page"><ErrorState error={s.error} onRetry={s.reload} /></main>;
  if (!d) return null;
  const c = d.community;
  return (
    <main className="page page-wide">
      <div className="page-head">
        <div className="row-2"><Avatar src={c.iconUrl} name={c.name} size={48} /><div><h1 className="h3">{c.name}</h1><div className="xs muted">{fmtNum(c.memberCount, locale)} {t("communities.members")}</div></div></div>
        <div className="row">
          {isMember && <button className="btn btn-ghost btn-sm" onClick={invite}><Icon name="share" size={16} /> {t("communities.invite")}</button>}
          {isMember && !d.membership?.isOwner && <button className="btn btn-ghost btn-sm" onClick={leave}>{t("communities.leave")}</button>}
          {!isMember && (d.membership?.status === "pending" ? <span className="badge badge-warning">{t("communities.pending")}</span> : <button className="btn btn-primary btn-sm" disabled={busy || d.membership?.status === "banned"} onClick={join}>{t("communities.join")}</button>)}
        </div>
      </div>
      {!isMember ? <Empty icon="lock" title={c.isPrivate ? t("communities.privateNotice") : (c.description || t("communities.joinToSee"))} /> : (
        <div className="community-layout">
          <nav className="card community-channels" aria-label={t("communities.channels")}>
            {/* القنوات مجمّعة حسب القسم بترتيب ظهورها، كما في التطبيق */}
            {channels.reduce<{ category: string | null; items: Channel[] }[]>((acc, ch) => {
              const g = acc.find((x) => x.category === ch.category);
              if (g) g.items.push(ch); else acc.push({ category: ch.category, items: [ch] });
              return acc;
            }, []).map((g) => (
              <div key={g.category ?? "-"} className="channel-group" role="group" aria-label={g.category ?? t("communities.channels")}>
                <div className="channel-group-title xs faint bold">{g.category ?? t("communities.channels")}</div>
                {g.items.map((ch) => (
                  <button key={ch.id} className={`navlink ${current?.id === ch.id ? "active" : ""}`} onClick={() => nav(`/c/${id}/${ch.id}`)}>
                    <Icon name={chIcon(ch.type)} size={18} /><span className="grow ellipsis">{ch.name}</span>{ch.voice.length > 0 && <span className="badge badge-success">{ch.voice.length}</span>}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <section className="card community-main">
            {!current ? <Empty icon="hash" title={t("common.empty")} /> : ["text", "announcement"].includes(current.type) ? <ChannelChat key={current.id} channel={current} /> : <VoiceChannel key={current.id} channel={current} />}
          </section>
        </div>
      )}
    </main>
  );
}

function ChannelChat({ channel }: { channel: Channel }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<Msg[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<{ loading: boolean; error: unknown }>({ loading: true, error: null });
  const [body, setBody] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const load = async (c?: string | null) => {
    setState({ loading: true, error: null });
    try {
      const r = await api<{ items: Msg[]; nextCursor: string | null }>(`/channels/${channel.id}/messages`, { query: { cursor: c ?? undefined } });
      setItems((x) => c ? [...r.items.reverse(), ...x] : r.items.reverse());
      setCursor(r.nextCursor);
      setState({ loading: false, error: null });
      if (!c) requestAnimationFrame(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight }));
    } catch (e) { setState({ loading: false, error: e }); }
  };
  useEffect(() => { load(); }, [channel.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const so = getSocket();
    if (!so) return;
    so.emit("channel:subscribe", { channelId: channel.id });
    const onM = (m: Msg & { channelId: string }) => { if (m.channelId !== channel.id) return; setItems((x) => x.some((y) => y.id === m.id) ? x : [...x, m]); requestAnimationFrame(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" })); };
    const onD = (p: { id: string }) => setItems((x) => x.filter((m) => m.id !== p.id));
    const onU = (m: Msg) => setItems((x) => x.map((y) => y.id === m.id ? { ...y, ...m, author: y.author } : y));
    so.on("channel:message", onM); so.on("channel:message-deleted", onD); so.on("channel:message-updated", onU);
    return () => { so.emit("channel:unsubscribe", { channelId: channel.id }); so.off("channel:message", onM); so.off("channel:message-deleted", onD); so.off("channel:message-updated", onU); };
  }, [channel.id]);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const b = body.trim(); if (!b) return;
    setBody("");
    try { const r = await api<{ message: Msg }>(`/channels/${channel.id}/messages`, { body: { body: b } }); if (r.message) setItems((x) => x.some((y) => y.id === r.message.id) ? x : [...x, r.message]); }
    catch (x) { toast(errorText(x, t)); setBody(b); }
  };
  return (
    <div className="channel-chat">
      <div className="row-2 channel-head"><Icon name={chIcon(channel.type)} size={18} /><b>{channel.name}</b>{channel.topic && <span className="small muted ellipsis">{channel.topic}</span>}</div>
      <div ref={listRef} className="channel-msgs">
        {cursor && <button className="btn btn-ghost btn-sm" onClick={() => load(cursor)} disabled={state.loading}>{t("common.loadMore")}</button>}
        {state.error ? <ErrorState error={state.error} onRetry={() => load()} /> : state.loading && items.length === 0 ? <Loading lines={2} /> : items.length === 0 ? <Empty icon="hash" title={t("communities.noMessages")} /> : items.map((m) => (
          <div key={m.id} className="row-2 channel-msg">
            <Avatar src={m.author.avatarUrl} name={m.author.displayName} size={36} userId={m.author.id} />
            <div className="grow"><div className="row"><b className="small">{m.author.displayName}</b><span className="xs faint">{timeAgo(m.createdAt, t)}</span></div>{m.body && <div className="small"><RichText text={m.body} /></div>}</div>
          </div>
        ))}
      </div>
      <form className="row" onSubmit={send}><input className="input grow" maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} placeholder={`#${channel.name}`} aria-label={channel.name} /><button className="btn btn-primary" aria-label={t("common.send")}><Icon name="send" size={18} /></button></form>
    </div>
  );
}

function VoiceChannel({ channel }: { channel: Channel }) {
  const { t } = useI18n();
  const [rtc, setRtc] = useState<{ url: string; token: string; canSpeak: boolean; canScreenShare: boolean } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(channel.voice.length);
  useEffect(() => {
    const so = getSocket();
    if (!so) return;
    so.emit("channel:subscribe", { channelId: channel.id });
    const h = (p: { channelId: string; participants: unknown[] }) => { if (p.channelId === channel.id) setCount(p.participants.length); };
    so.on("voice:state", h);
    return () => { so.emit("channel:unsubscribe", { channelId: channel.id }); so.off("voice:state", h); };
  }, [channel.id]);
  const join = async () => {
    setBusy(true); setErr(null);
    try { const r = await api<{ rtc: { url: string; token: string }; canSpeak: boolean; canScreenShare: boolean }>(`/channels/${channel.id}/voice/join`, { body: {} }); setRtc({ ...r.rtc, canSpeak: r.canSpeak, canScreenShare: r.canScreenShare }); }
    catch (x) { setErr(x); } finally { setBusy(false); }
  };
  const leave = () => { setRtc(null); api(`/channels/${channel.id}/voice/leave`, { body: {} }).catch(() => {}); };
  useEffect(() => () => { if (rtc) api(`/channels/${channel.id}/voice/leave`, { body: {} }).catch(() => {}); }, [rtc, channel.id]);
  return (
    <div className="stack">
      <div className="row-2 channel-head"><Icon name={chIcon(channel.type)} size={18} /><b>{channel.name}</b><span className="badge">{count} {t("communities.inVoice")}</span></div>
      {rtc ? <RtcRoom url={rtc.url} token={rtc.token} video={channel.type === "video"} publish={rtc.canSpeak} canScreenShare={rtc.canScreenShare} onLeave={leave} /> : (
        <div className="state">
          <span className="state-icon"><Icon name={chIcon(channel.type)} /></span>
          {err ? <div className="alert alert-error">{errorText(err, t)}</div> : <div className="small muted">{channel.topic ?? ""}</div>}
          <button className="btn btn-primary" disabled={busy} onClick={join}>{busy ? t("common.loading") : t("communities.joinVoice")}</button>
        </div>
      )}
    </div>
  );
}

export function InviteAccept() {
  const { code = "" } = useParams();

  const nav = useNavigate();
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => {
    api<{ communityId: string; slug?: string }>(`/invites/${encodeURIComponent(code)}/accept`, { body: {} })
      .then((r) => nav(`/c/${r.slug ?? r.communityId}`, { replace: true }), setErr);
  }, [code]); // eslint-disable-line react-hooks/exhaustive-deps
  return <main className="page">{err ? <ErrorState error={err} /> : <Loading lines={1} />}</main>;
}
