import { router } from "expo-router";
import { View } from "react-native";
import { formatMoney, type Cart as CartData } from "@whsto/store-api";
import { options, pick } from "@whsto/store-shared";
import { Gate, Qty } from "../../components/shop";
import { Btn, Card, Empty, ErrorNote, Icon, IconBtn, Img, LinkTxt, Load, Note, Row, Screen, Sum, Txt } from "../../components/ui";
import { useAuth } from "../../lib/auth";
import { useCart } from "../../lib/cart";
import { useAction, useLoad } from "../../lib/hooks";
import { useT } from "../../lib/i18n";
import { useC } from "../../lib/theme";

export default function Cart() { const { t } = useT(), { me, waiting } = useAuth(); return waiting ? <Screen back={false} title={t("cart.title")}><Gate>{null}</Gate></Screen> : <Inner key={me?.id ?? "guest"} />; }
export const totals = (list: { amount: number; currency: string }[], lang: string) => { const m = new Map<string, number>(); for (const x of list) m.set(x.currency, (m.get(x.currency) ?? 0) + x.amount); return [...m].map(([currency, amount]) => formatMoney({ amount, currency }, lang)).join(" + "); };
function Inner() {
  const { t, lang, rtl } = useT(), { load } = useCart(), l = useLoad("cart", () => load(), true), stores = l.data?.cart.stores ?? [], bad = stores.some((s) => s.items.some((i) => i.state !== "ok"));
  return <Screen page back={false} title={t("cart.title")} of={l} foot={!!stores.length && <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}><View style={{ flex: 1 }}><Txt size={13} dim numberOfLines={1}>{t(bad ? "cart.fix" : "cart.subtotal")}</Txt><Txt size={19} w={700}>{totals(stores.map((s) => s.subtotal), lang)}</Txt></View><Btn kind="main" title={t("cart.checkout")} disabled={bad} onPress={() => router.push("/checkout")} style={{ minWidth: 150 }} /></View>}>
    <Load of={l}>{() => stores.length ? <>{stores.map((s) => <Card key={s.store.id}><View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><Icon name="shop" size={20} /><LinkTxt style={{ minHeight: 32 }} onPress={() => router.push(`/s/${s.store.slug}`)}>{s.store.name}</LinkTxt><Icon name="next" flip={rtl} size={16} /></View>{s.items.map((i) => <Item key={i.variantId} i={i} reload={l.reload} />)}{stores.length > 1 && <Sum bold k={t("cart.subtotal")} v={formatMoney(s.subtotal, lang)} />}</Card>)}
      <Txt size={14} dim>{t("cart.ship_later")}</Txt>{stores.length > 1 && <Txt size={14} dim>{t("cart.separate")}</Txt>}{bad && <Note bad>{t("cart.fix")}</Note>}</> : <View style={{ alignItems: "center", paddingTop: 48 }}><Icon name="cart" size={56} color="#a99cc4" /><Empty text={t("cart.empty")} action={t("c.go_market")} onAction={() => router.navigate("/")} /></View>}</Load></Screen>;
}
function Item({ i, reload }: { i: CartData["stores"][number]["items"][number]; reload(): Promise<void> }) {
  const { t, lang } = useT(), c = useC(), cart = useCart(), name = pick(i.title, lang), put = useAction(async (qty: number) => { await cart.put(i.variantId, qty); await reload(); });
  return <View style={{ flexDirection: "row", gap: 12 }}><Img url={i.image} style={{ width: 88, height: 88, borderRadius: 8 }} /><View style={{ flex: 1, gap: 2 }}><View style={{ flexDirection: "row", alignItems: "flex-start" }}><Txt size={15} numberOfLines={2} accessibilityRole="link" style={{ flex: 1 }} onPress={() => router.push(`/p/${i.productId}`)}>{name}</Txt><IconBtn name="trash" color={c.dim} label={t("cart.remove_of", { name })} onPress={() => void put.run(0)} /></View>{!!options(i.options) && <Txt size={13} dim>{options(i.options)}</Txt>}
    {i.state !== "ok" && <Txt size={14} color={c.bad} w={500}>{i.state === "gone" ? t("cart.gone") : t("cart.short", { n: i.available ?? 0 })}</Txt>}
    <Row style={{ justifyContent: "space-between" }}><Txt size={17} w={700}>{formatMoney(i.price, lang)}</Txt>{i.state !== "gone" && <Qty value={i.qty} label={name} busy={put.busy} onChange={(n) => void put.run(n)} />}</Row>{i.state === "short" && !!i.available && <Btn title={t("cart.take", { n: i.available })} busy={put.busy} onPress={() => void put.run(i.available!)} />}<ErrorNote error={put.error} /></View></View>;
}
