import { useEffect, useState } from "react";
import { AppState, Linking, Platform, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { router } from "expo-router";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { useAsync } from "../lib/useAsync";
import { PLAY_BUILD, WEB_URL } from "../lib/config";
import { buy, connectStore, disconnectStore, iapSupported, loadProducts, onPurchase, retryPending, type StoreProduct } from "../lib/iap";
import { fmtDate, fmtNum } from "@whsto/i18n";
import { Button, Card, Chip, Empty, ErrorState, Header, Loading, Notice, Row, Screen, Txt, useToast } from "../components/ui";
import { C, S } from "../lib/theme";
import { GiftHistory } from "../components/GiftHistory";
import { DisputeList, TX_CATS, type TxCat } from "../components/WalletLedger";

/** وضع الشحن في التطبيق تحدده الإدارة: web_link = رابط الموقع الرسمي، iap = متجر التطبيقات، view_only = عرض فقط */
type WalletCfg = { mobileMode: "web_link" | "iap" | "view_only"; webRechargeUrl: string | null };

type Wallet = { coins: number; promoCoins: number; diamonds: number; frozen: boolean };
type Pkg = { id: string; sku: string; coins: number; bonusCoins: number; googleProductId: string | null; appleProductId: string | null };
type Tx = { id: string; type: string; currency: string; amount: number; createdAt: string };

export default function WalletScreen() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const w = useAsync(() => api<{ wallet: Wallet }>("/wallet"), []);
  const pk = useAsync(() => api<{ items: Pkg[] }>("/wallet/packages"), []);
  const [cat, setCat] = useState<TxCat | "all">("all");
  const tx = useAsync(() => api<{ items: Tx[] }>("/wallet/transactions", { query: cat === "all" ? { limit: 30 } : { limit: 30, category: cat } }), [cat]);
  const cfg = useAsync(() => api<WalletCfg>("/wallet/config").catch(() => null), []);
  // إن تعذّر جلب الإعداد نبقي السلوك السابق (المتجر حيث يتوفر)
  const wanted: WalletCfg["mobileMode"] = cfg.data?.mobileMode ?? (iapSupported ? "iap" : "web_link");
  // نسخة Google Play لا تعرض زر الشحن عبر الموقع (سياسة الدفع في المتجر)، فتعرض الرصيد فقط بدلاً منه
  const mode: WalletCfg["mobileMode"] = PLAY_BUILD && wanted === "web_link" ? "view_only" : wanted;
  const useIap = mode === "iap" && iapSupported;
  const [store, setStore] = useState<{ state: "idle" | "loading" | "ready" | "error"; products: StoreProduct[]; error?: string }>({ state: iapSupported ? "loading" : "idle", products: [] });
  const [buying, setBuying] = useState<string | null>(null);
  const skuOf = (p: Pkg) => (Platform.OS === "ios" ? p.appleProductId : p.googleProductId);

  useEffect(() => {
    if (!useIap || !pk.data) return;
    let alive = true;
    (async () => {
      try {
        await connectStore();
        await retryPending();
        const products = await loadProducts(pk.data!.items.map(skuOf).filter((x): x is string => !!x));
        if (alive) setStore({ state: "ready", products });
      } catch (e) { if (alive) setStore({ state: "error", products: [], error: errorText(e, t) }); }
    })();
    return () => { alive = false; };
  }, [pk.data, useIap]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { disconnectStore(); }, []);
  useEffect(() => onPurchase((r) => {
    setBuying(null);
    if (r.ok) { toast(`+${fmtNum(r.coins ?? 0, locale)} ${t("wallet.coins")}`); w.reload(); tx.reload(); }
    else if (r.code === "store_error") toast(t("mobile.storeError"));
    else if (r.code !== "cancelled") { const k = `errors.${r.code}`; const v = t(k); toast(v !== k ? v : t("mobile.purchasePending")); }
  }), [locale]); // eslint-disable-line react-hooks/exhaustive-deps

  const purchase = async (p: Pkg) => {
    const sku = skuOf(p);
    if (!sku) return;
    setBuying(p.id);
    try { await buy(sku); } catch (e) { setBuying(null); toast(errorText(e, t)); }
  };
  const reload = () => { w.reload(); pk.reload(); tx.reload(); cfg.reload(); };
  // بعد الشحن من الموقع والعودة للتطبيق: نحدّث الرصيد والسجل (الرصيد يتغير فقط بعد تأكيد الخادم عبر Webhook)
  useEffect(() => { const sub = AppState.addEventListener("change", (st) => { if (st === "active") { w.reload(); tx.reload(); } }); return () => sub.remove(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const openWeb = () => Linking.openURL(cfg.data?.webRechargeUrl ?? `${WEB_URL}/wallet`);
  const wallet = w.data?.wallet;
  return (
    <Screen>
      <Header title={t("wallet.title")} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: S(2), gap: S(2) }} refreshControl={<RefreshControl refreshing={false} onRefresh={reload} tintColor={C.purple} />}>
        {w.loading && !wallet ? <Loading /> : w.error && !wallet ? <ErrorState error={w.error} onRetry={w.reload} /> : wallet && <>
          {wallet.frozen && <Notice text={t("wallet.frozen")} />}
          <Row gap={1}>
            {([["wallet.coins", wallet.coins], ["ledger.points", wallet.promoCoins], ["wallet.diamonds", wallet.diamonds]] as const).map(([k, v]) => (
              <Card key={k} style={{ flex: 1, alignItems: "center", gap: 4, padding: S(1.5) }}>
                <Txt variant="title" style={{ textAlign: "center" }}>{fmtNum(v, locale)}</Txt>
                <Txt variant="faint" style={{ textAlign: "center" }}>{t(k)}</Txt>
              </Card>
            ))}
          </Row>
          <Txt variant="faint">{t("wallet.notes")} {t("ledger.pointsHint")}</Txt>
          <Button kind="ghost" small icon="star" title={t("subs.title")} onPress={() => router.push("/subscriptions")} testID="wallet-subs" />
        </>}

        <Txt variant="title">{t("wallet.recharge")}</Txt>
        {cfg.loading && !cfg.data ? <Loading /> : mode === "view_only" ? (
          <Card><Txt variant="muted" testID="wallet-view-only">{t("idn.wallet.viewOnly")}</Txt></Card>
        ) : !useIap ? (
          <Card style={{ gap: S(1.5) }} glowing>
            <View testID="wallet-web-recharge" style={{ gap: S(1.5) }}>
              <Txt variant="muted">{t("idn.wallet.rechargeWebHint")}</Txt>
              <Button icon="globe" title={t("idn.wallet.rechargeWeb")} onPress={openWeb} testID="wallet-web-btn" />
              <Txt variant="faint">{t("idn.wallet.secure")}</Txt>
            </View>
          </Card>
        ) : pk.loading || store.state === "loading" ? <Loading /> : pk.error ? <ErrorState error={pk.error} onRetry={pk.reload} />
          : store.state === "error" ? <Notice text={`${t("mobile.storeError")} ${store.error ?? ""}`} />
          : (() => {
            const avail = (pk.data?.items ?? []).map((p) => ({ p, sp: store.products.find((x) => x.id === skuOf(p)) })).filter((x) => x.sp);
            if (!avail.length) return <Empty icon="wallet" title={t("mobile.noStoreProducts")} />;
            return avail.map(({ p, sp }) => (
              <Card key={p.id}>
                <Row style={{ justifyContent: "space-between" }}>
                  <View style={{ flex: 1 }}>
                    <Txt variant="bold">{fmtNum(p.coins, locale)} {t("wallet.coins")}</Txt>
                    {p.bonusCoins > 0 && <Txt variant="small" style={{ color: C.success }}>+{fmtNum(p.bonusCoins, locale)} {t("wallet.bonus")}</Txt>}
                  </View>
                  <Button small title={sp!.displayPrice} loading={buying === p.id} disabled={!!buying || wallet?.frozen} onPress={() => purchase(p)} />
                </Row>
              </Card>
            ));
          })()}

        <Txt variant="title">{t("giftLog.title")}</Txt>
        <GiftHistory />

        <Txt variant="title">{t("wallet.history")}</Txt>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: S(1) }} testID="tx-cats">
          {(["all", ...TX_CATS] as const).map((c) => <Chip key={c} label={c === "all" ? t("ledger.all") : t(`ledger.cats.${c}`)} active={cat === c} onPress={() => setCat(c)} />)}
        </ScrollView>
        {tx.loading && !tx.data ? <Loading /> : tx.error ? <ErrorState error={tx.error} onRetry={tx.reload} /> : !tx.data?.items.length ? <Empty icon="inbox" title={t("wallet.noTx")} /> : (
          <Card style={{ padding: 0 }}>
            {tx.data.items.map((x, i) => (
              <Pressable key={x.id} accessibilityRole="button" testID="tx-row" onPress={() => router.push({ pathname: "/wallet-tx", params: { id: x.id } })}><Row style={{ padding: S(1.5), borderTopWidth: i ? 1 : 0, borderTopColor: C.border, justifyContent: "space-between" }}>
                <View style={{ flex: 1 }}><Txt>{t(`wallet.tx.${x.type}`)}</Txt><Txt variant="faint">{fmtDate(x.createdAt, locale)}</Txt></View>
                <Txt variant="bold" style={{ color: x.amount > 0 ? C.success : C.text }}>{x.amount > 0 ? "+" : ""}{fmtNum(x.amount, locale)} {x.currency === "diamonds" ? "💎" : ""}</Txt>
              </Row></Pressable>
            ))}
          </Card>
        )}

        <Txt variant="title">{t("ledger.disputes")}</Txt>
        <DisputeList />
      </ScrollView>
    </Screen>
  );
}
