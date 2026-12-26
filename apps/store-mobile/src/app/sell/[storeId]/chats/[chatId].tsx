import { useLocalSearchParams } from "expo-router";
import { can, endpoints as E, type Chat } from "@whsto/store-api";
import { Thread } from "../../../../components/chat";
import { Gate } from "../../../../components/shop";
import { LinkTxt, Load, Screen, useToast } from "../../../../components/ui";
import { store } from "../../../../lib/api";
import { useAuth } from "../../../../lib/auth";
import { confirm } from "../../../../lib/confirm";
import { useAction, useLoad } from "../../../../lib/hooks";
import { useT } from "../../../../lib/i18n";

export default function SellerChat() { const { t } = useT(), { me } = useAuth(); return me ? <Inner key={me.id} /> : <Screen title={t("chat.title")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const params = useLocalSearchParams<{ storeId: string; chatId: string }>(), { t } = useT(), p = { storeId: params.storeId, chatId: params.chatId };
  const l = useLoad(p.chatId, async () => { const [a, c] = await Promise.all([store.call(E.merchantStore, { params: { storeId: p.storeId } }), store.call(E.merchantChat, { params: p, query: { limit: 1 } })]); return { s: a.store, name: c.chat.customer.displayName }; });
  if (!l.data) return <Screen title={t("chat.title")}><Load of={l}>{() => null}</Load></Screen>;
  const { s, name } = l.data, write = can(s.role, "orders.write") && s.moderation !== "suspended" && s.status !== "closed";
  return <Thread me="seller" title={name} locked={!write} match={(h) => h.chatId === p.chatId} right={(c, set) => write && <Block c={c} set={set} p={p} />}
    load={(cursor) => store.call(E.merchantChat, { params: p, query: { cursor, limit: 30 } })} read={() => store.call(E.readMerchantChat, { params: p })} send={(body, productId) => store.call(E.replyChat, { params: p, body: { body, productId } })} />;
}
function Block({ c, set, p }: { c: Chat; set(c: Chat): void; p: { storeId: string; chatId: string } }) {
  const { t, err } = useT(), toast = useToast(), go = useAction(async () => {
    if (!c.blocked && !await confirm(t("chat.block_ask"), t("chat.block"), t("c.cancel"))) return;
    try { set((await store.call(E.blockChat, { params: p, body: { blocked: !c.blocked } })).chat); toast(t("c.saved")); } catch (e) { toast(err(e)); }
  });
  return <LinkTxt onPress={() => void go.run()} style={{ paddingHorizontal: 8 }}>{t(c.blocked ? "chat.unblock" : "chat.block")}</LinkTxt>;
}
