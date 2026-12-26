import { router } from "expo-router";
import { View } from "react-native";
import { endpoints as E, formatMoney, type Cart as CartData } from "@whsto/store-api";
import { options, pick } from "@whsto/store-shared";
import { Gate, Qty } from "../../components/shop";
import { Btn, Empty, ErrorNote, Img, Line, LinkTxt, Load, Note, Row, Screen, Sum, Txt } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useAction, useLoad } from "../../lib/hooks";
import { useT } from "../../lib/i18n";
import { useC } from "../../lib/theme";

export default function Cart() { const { t } = useT(), { me } = useAuth(); return me ? <Inner key={me.id} /> : <Screen back={false} title={t("cart.title")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const { t, lang } = useT(), { setCount } = useAuth(), l = useLoad("cart", async () => { const r = await store.call(E.cart, {}); setCount(r.cart.count); return r; }, true), stores = l.data?.cart.stores ?? [], bad = stores.some((s) => s.items.some((i) => i.state !== "ok"));
  return <Screen back={false} title={t("cart.title")} of={l} foot={!!stores.length && <><Btn kind="main" title={t("cart.checkout")} disabled={bad} onPress={() => router.push("/checkout")} /><Txt size={13} dim center>{t(bad ? "cart.fix" : "cart.ship_later")}</Txt></>}>
    <Load of={l}>{() => stores.length ? <>{stores.map((s) => <View key={s.store.id}><LinkTxt onPress={() => router.push(`/s/${s.store.slug}`)}>{s.store.name}</LinkTxt>{s.items.map((i) => <Item key={i.variantId} i={i} reload={l.reload} />)}<View style={{ paddingTop: 10 }}><Sum bold k={t("cart.subtotal")} v={formatMoney(s.subtotal, lang)} /></View></View>)}
      {stores.length > 1 && <Txt dim>{t("cart.separate")}</Txt>}{bad && <Note bad>{t("cart.fix")}</Note>}</> : <Empty text={t("cart.empty")} action={t("c.go_market")} onAction={() => router.push("/")} />}</Load></Screen>;
}
function Item({ i, reload }: { i: CartData["stores"][number]["items"][number]; reload(): Promise<void> }) {
  const { t, lang } = useT(), c = useC(), { setCount } = useAuth(), name = pick(i.title, lang), put = useAction(async (qty: number) => { setCount((await store.call(E.setCartItem, { params: { variantId: i.variantId }, body: { qty } })).count); await reload(); });
  return <Line style={{ flexDirection: "row", gap: 12 }}><Img url={i.image} size={64} /><View style={{ flex: 1, gap: 4 }}><LinkTxt style={{ minHeight: 28 }} onPress={() => router.push(`/p/${i.productId}`)}>{name}</LinkTxt>{!!options(i.options) && <Txt size={14} dim>{options(i.options)}</Txt>}<Txt w={700}>{formatMoney(i.price, lang)}</Txt>
    {i.state !== "ok" && <Txt color={c.bad} w={500}>{i.state === "gone" ? t("cart.gone") : t("cart.short", { n: i.available ?? 0 })}</Txt>}
    <Row>{i.state !== "gone" && <Qty value={i.qty} label={name} busy={put.busy} onChange={(n) => void put.run(n)} />}{i.state === "short" && !!i.available && <Btn title={t("cart.take", { n: i.available })} busy={put.busy} onPress={() => void put.run(i.available!)} />}<LinkTxt onPress={() => void put.run(0)}>{t("c.remove")}</LinkTxt></Row><ErrorNote error={put.error} /></View></Line>;
}
