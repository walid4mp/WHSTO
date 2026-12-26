import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Chat, ChatMessage } from "@whsto/store-api";
import { dateTime, isGone, pick } from "@whsto/store-shared";
import { useT } from "./lib/i18n";
import { isLive, onChat } from "./lib/live";
import { useAction } from "./lib/util";
import { ErrorNote, Icon, onSubmit } from "./ui";

/** يعيد القراءة عند وصول رسالة، وعند العودة إلى الصفحة، وكل 12 ثانية إن انقطع الاتصال اللحظي */
export function useFresh(run: () => unknown, match: (h: { storeId: string; chatId: string }) => boolean = () => true) {
  const f = useRef(run), m = useRef(match); f.current = run; m.current = match;
  useEffect(() => {
    const go = () => { if (document.visibilityState === "visible") f.current(); };
    const off = onChat((h) => { if (m.current(h)) go(); }), timer = setInterval(() => { if (!isLive()) go(); }, 12_000);
    document.addEventListener("visibilitychange", go);
    return () => { off(); clearInterval(timer); document.removeEventListener("visibilitychange", go); };
  }, []);
}
type Page = { items: ChatMessage[]; nextCursor: string | null; chat: Chat | null };
type Asked = { id: string; title: string; image?: string | null };
/**
 * محادثة واحدة، للزبون والبائع. me: أي الطرفين أنا.
 * تُقرأ من الخادم دائماً، والإشعار اللحظي يقول «اقرأ» فقط.
 */
export function Thread({ me, load, send, read, match, head, intro, about, locked }: {
  me: "customer" | "seller"; load(cursor?: string): Promise<Page>; send(body: string, productId?: string): Promise<{ message: ChatMessage }>; read(): Promise<unknown>;
  match(h: { storeId: string; chatId: string }): boolean; head(c: Chat | null, setChat: (c: Chat) => void): ReactNode; intro?: string; about?: Asked; locked?: boolean;
}) {
  const { t, lang, err } = useT(), [items, setItems] = useState<ChatMessage[]>(), [chat, setChat] = useState<Chat | null>(null), [older, setOlder] = useState<string | null>(null), [error, setError] = useState<unknown>(), [text, setText] = useState(""), [ask, setAsk] = useState<Asked | undefined>(about);
  const box = useRef<HTMLDivElement>(null), stick = useRef(true), first = useRef(true), on = useRef(true);
  useEffect(() => { on.current = true; return () => { on.current = false; }; }, []);
  useEffect(() => setAsk(about), [about?.id]);
  const merge = (list: ChatMessage[]) => setItems((p) => [...new Map([...(p ?? []), ...list].map((m) => [m.id, m])).values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
  const pull = useCallback(async () => {
    try {
      const d = await load(); if (!on.current) return;
      merge(d.items); setChat(d.chat); setError(undefined);
      if (first.current) { first.current = false; setOlder(d.nextCursor); }
      if (d.chat?.unread && document.visibilityState === "visible") { await read(); window.dispatchEvent(new Event("store:chat-read")); }
    } catch (e) { if (on.current && (first.current || isGone(e))) setError(e); }
  }, []);
  useEffect(() => { void pull(); }, []);
  useFresh(pull, match);
  const more = useAction(async () => { const d = await load(older!), b = box.current, h = b?.scrollHeight ?? 0; stick.current = false; merge(d.items); setOlder(d.nextCursor); requestAnimationFrame(() => { if (b) b.scrollTop += b.scrollHeight - h; }); });
  const go = useAction(async () => { const body = text.trim(); if (!body) return; stick.current = true; const r = await send(body, ask?.id); setText(""); setAsk(undefined); merge([r.message]); void pull(); });
  useEffect(() => { const b = box.current; if (b && stick.current) b.scrollTop = b.scrollHeight; }, [items]);
  if (error && !items) return <div className="empty" role="alert"><p>{err(error)}</p><button className="btn" onClick={() => void pull()}>{t("c.retry")}</button></div>;
  if (!items) return <div className="loading" role="status"><span className="sr">{t("c.loading")}</span></div>;
  const mine = items.filter((m) => m.by === me).at(-1), closed = locked || chat?.blocked;
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia("(pointer: fine)").matches) { e.preventDefault(); void go.run(); } };
  return <section className="thread">
    {head(chat, setChat)}
    <div className="talk" ref={box} tabIndex={0} role="log" aria-label={t("chat.title")} onScroll={(e) => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80; }}>
      {older && <p className="more"><button className="btn" disabled={more.busy} onClick={() => void more.run()}>{t("chat.older")}</button></p>}<ErrorNote error={more.error} />
      {!items.length && intro && <p className="intro">{intro}</p>}
      <ol>{items.map((m) => <li key={m.id} className={m.by === me ? "me" : ""}>
        {m.product && <Link className="about-p" to={`/p/${m.product.id}`}>{m.product.image && <img src={m.product.image} alt="" />}<span>{pick(m.product.title, lang)}</span></Link>}
        <p dir="auto">{m.body}</p><small>{dateTime(m.createdAt, lang)}{m === mine && `، ${t(chat?.seenAt && chat.seenAt >= m.createdAt ? "chat.seen" : "chat.sent")}`}</small></li>)}</ol>
    </div>
    {closed ? <p className="note">{t("chat.blocked")}</p> : <form className="say" onSubmit={onSubmit(go.run)}>
      {ask && <p className="about-p">{ask.image && <img src={ask.image} alt="" />}<span>{t("chat.about", { name: ask.title })}</span><button type="button" className="icon" aria-label={t("c.remove")} onClick={() => setAsk(undefined)}><Icon name="x" /></button></p>}
      <ErrorNote error={go.error} />
      <textarea rows={1} dir="auto" maxLength={2000} aria-label={t("chat.write")} placeholder={t("chat.write")} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={key} /><button className="btn main" disabled={go.busy || !text.trim()}>{t("chat.send")}</button>
    </form>}
  </section>;
}
/** قائمة المحادثات. الصورة والاسم للطرف الآخر */
export function ChatList({ items, me, to, now }: { items: Chat[]; me: "customer" | "seller"; to(c: Chat): string; now?: string }) {
  const { t, lang } = useT();
  return <ul className="chats">{items.map((c) => { const who = me === "customer" ? { name: c.store.name, pic: c.store.logoUrl } : { name: c.customer.displayName, pic: c.customer.avatarUrl };
    return <li key={c.id}><Link to={to(c)} aria-current={now === c.id || now === c.store.id ? "page" : undefined} className={c.unread ? "new" : ""}><Face {...who} /><span><b>{who.name}</b><span dir="auto">{c.last.by === me ? t("chat.you", { text: c.last.text }) : c.last.text}</span><small>{dateTime(c.last.at, lang)}</small></span>{c.unread && <i><span className="sr">{t("chat.unread")}</span></i>}</Link></li>; })}</ul>;
}
export const Face = ({ name, pic }: { name: string; pic: string | null }) => <span className="face" aria-hidden="true">{pic ? <img src={pic} alt="" /> : [...name.trim()][0]}</span>;
