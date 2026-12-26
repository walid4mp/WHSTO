import { router, useLocalSearchParams } from "expo-router";
import { endpoints as E } from "@whsto/store-api";
import { pick } from "@whsto/store-shared";
import { Thread } from "../../components/chat";
import { Gate } from "../../components/shop";
import { IconBtn, Load, Screen } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { useT } from "../../lib/i18n";

/** محادثة الزبون مع متجر. تُعرف بالمتجر، فتُفتح قبل أول رسالة */
export default function CustomerChat() { const { t } = useT(), { me } = useAuth(); return me ? <Inner key={me.id} /> : <Screen title={t("chat.title")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const { storeId, product } = useLocalSearchParams<{ storeId: string; product?: string }>(), { t, lang } = useT(), params = { storeId };
  const l = useLoad(`${storeId}${product}`, async () => { const [a, p] = await Promise.all([store.call(E.chat, { params, query: { limit: 1 } }), product ? store.call(E.product, { params: { id: product } }).catch(() => null) : null]); return { s: a.store, p: p?.product.store.id === storeId ? p.product : null }; });
  if (!l.data) return <Screen title={t("chat.title")}><Load of={l}>{() => null}</Load></Screen>;
  const { s, p } = l.data;
  return <Thread me="customer" title={s.name} intro={t("chat.start", { store: s.name })} about={p ? { id: p.id, title: pick(p.title, lang) } : undefined} match={(h) => h.storeId === storeId} right={() => <IconBtn name="shop" label={t("product.visit")} onPress={() => router.push(`/s/${s.slug}`)} />}
    load={(cursor) => store.call(E.chat, { params, query: { cursor, limit: 30 } })} read={() => store.call(E.readChat, { params })} send={(body, productId) => store.call(E.sendChat, { params, body: { body, productId } })} />;
}
