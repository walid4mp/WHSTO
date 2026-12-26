import { Link, useParams, useSearchParams } from "react-router-dom";
import { endpoints as E } from "@whsto/store-api";
import { pick } from "@whsto/store-shared";
import { ChatList, Face, Thread, useFresh } from "../Chat";
import { store } from "../lib/api";
import { useT } from "../lib/i18n";
import { useLoad, usePages } from "../lib/util";
import { Load, More, useTitle } from "../ui";

/** رسائل الزبون مع المتاجر. المحادثة تُعرف بالمتجر، فتُفتح قبل أول رسالة */
export default function Chats() {
  const { storeId } = useParams(), { t } = useT(); useTitle(t("chat.title"));
  const l = usePages("chats", (cursor) => store.call(E.chats, { query: { cursor } }));
  useFresh(l.reload);
  return <div className={`wrap inbox${storeId ? " open" : ""}`}><div className="side"><h1>{t("chat.title")}</h1>
      <Load of={l}>{(d) => d.items.length ? <ChatList items={d.items} me="customer" now={storeId} to={(c) => `/chats/${c.store.id}`} /> : <p className="dim">{t("chat.none")}</p>}</Load><More of={l} /></div>
    {storeId ? <One key={storeId} storeId={storeId} sent={() => void l.reload()} /> : <p className="pickone">{!!l.data?.items.length && t("chat.pick")}</p>}</div>;
}
function One({ storeId, sent }: { storeId: string; sent(): void }) {
  const { t, lang } = useT(), productId = useSearchParams()[0].get("product"), params = { storeId };
  const s = useLoad(storeId, () => store.call(E.chat, { params, query: { limit: 1 } })), p = useLoad(`ask${productId}`, async () => (productId ? (await store.call(E.product, { params: { id: productId } })).product : null));
  const about = p.data && p.data.store.id === storeId ? { id: p.data.id, title: pick(p.data.title, lang), image: p.data.images[0]?.url } : undefined;
  return <Load of={s}>{(d) => <Thread me="customer" about={about} intro={t("chat.start", { store: d.store.name })} match={(h) => h.storeId === storeId}
    load={(cursor) => store.call(E.chat, { params, query: { cursor, limit: 30 } })} read={() => store.call(E.readChat, { params })}
    send={async (body, id) => { const r = await store.call(E.sendChat, { params, body: { body, productId: id } }); sent(); return r; }}
    head={() => <header><Link className="link back" to="/chats">{t("chat.title")}</Link><Face name={d.store.name} pic={d.store.logoUrl} /><h2><Link to={`/s/${d.store.slug}`}>{d.store.name}</Link></h2></header>} />}</Load>;
}
