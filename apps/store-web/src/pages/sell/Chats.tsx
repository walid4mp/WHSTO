import { Link, useParams } from "react-router-dom";
import { can, endpoints as E, type Chat, type Result } from "@whsto/store-api";
import { ChatList, Face, Thread, useFresh } from "../../Chat";
import { store } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { useAction, usePages } from "../../lib/util";
import { ErrorNote, Load, More, useToast } from "../../ui";
import type { Panel } from "./Manage";

export default function SellerChats({ s, locked }: Panel) {
  const { chatId } = useParams(), { t } = useT(), params = { storeId: s.id };
  const l = usePages<Chat, Result<typeof E.merchantChats>>(`chats${s.id}`, (cursor) => store.call(E.merchantChats, { params, query: { cursor } }));
  useFresh(l.reload, (h) => h.storeId === s.id);
  return <div className={`inbox${chatId ? " open" : ""}`}><div className="side"><Load of={l}>{(d) => d.items.length ? <ChatList items={d.items} me="seller" now={chatId} to={(c) => `/sell/${s.id}/chats/${c.id}`} /> : <div className="empty"><p>{t("chat.none_seller")}</p></div>}</Load><More of={l} /></div>
    {chatId ? <One key={chatId} s={s} chatId={chatId} locked={locked || !can(s.role, "orders.write")} sent={() => void l.reload()} /> : <p className="pickone">{!!l.data?.items.length && t("chat.pick")}</p>}</div>;
}
function One({ s, chatId, locked, sent }: { s: Panel["s"]; chatId: string; locked: boolean; sent(): void }) {
  const params = { storeId: s.id, chatId };
  return <Thread me="seller" locked={locked} match={(h) => h.chatId === chatId}
    load={(cursor) => store.call(E.merchantChat, { params, query: { cursor, limit: 30 } })} read={async () => { await store.call(E.readMerchantChat, { params }); sent(); }}
    send={async (body, productId) => { const r = await store.call(E.replyChat, { params, body: { body, productId } }); sent(); return r; }}
    head={(c, set) => c && <Head c={c} set={set} s={s} write={!locked} />} />;
}
function Head({ c, set, s, write }: { c: Chat; set(c: Chat): void; s: Panel["s"]; write: boolean }) {
  const { t } = useT(), toast = useToast(), go = useAction(async () => { if (!c.blocked && !confirm(t("chat.block_ask"))) return; set((await store.call(E.blockChat, { params: { storeId: s.id, chatId: c.id }, body: { blocked: !c.blocked } })).chat); toast(t("c.saved")); });
  return <header><Link className="link back" to={`/sell/${s.id}/chats`}>{t("chat.title")}</Link><Face name={c.customer.displayName} pic={c.customer.avatarUrl} /><h2>{c.customer.displayName}</h2>{write && <button className="link" disabled={go.busy} onClick={() => void go.run()}>{t(c.blocked ? "chat.unblock" : "chat.block")}</button>}<ErrorNote error={go.error} /></header>;
}
