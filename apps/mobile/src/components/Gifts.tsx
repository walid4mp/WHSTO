import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { router } from "expo-router";
import { fmtNum } from "@whsto/i18n";
import { api } from "../lib/api";
import { giftAsset, loadSvga, preloadSvga, type Prepared } from "../lib/svga";
import { useAuth } from "../lib/auth";
import { useMotion } from "../lib/motion";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/useAsync";
import { uuid } from "../lib/uuid";
import { C, R, S, hexA } from "../lib/theme";
import { Button, Chip, ErrorState, Loading, Notice, Row, Sheet, Txt, useToast } from "./ui";
import { Icon } from "./Icon";
import { Appear, Pop, Pressy, useFx } from "./motion";
import { SvgaView } from "./gifts/SvgaView";
import type { GiftInfo } from "./gifts/GiftStage";

type Loc = { ar: string; en: string; fr: string };
export type Gift = GiftInfo & { category: string; priceCoins: number; rarity: string };

/** أيقونات الهدايا: /assets من موقع الويب، و/static و/v1 (الهدايا السينمائية والمرفوعة من الإدارة) من الخادم */
export const giftIcon = giftAsset;

const RARITY_ORDER = ["common", "rare", "epic", "legendary", "mythic"];
const RARITY_TINT: Record<string, string> = { epic: C.violet, legendary: C.gold, mythic: "#FF5FD2" };

/** معاينة حية صامتة للهدية المختارة (نفس مشغّل المسرح) */
function GiftPreview({ g }: { g: Gift }) {
  const { t } = useI18n();
  const win = useWindowDimensions();
  const { reduced } = useMotion();
  const [movie, setMovie] = useState<Prepared | null>(null);
  const [err, setErr] = useState(false);
  const on = !!g.animationUrl && g.animFormat === "svga" && !reduced;
  useEffect(() => {
    if (!on) return;
    let alive = true;
    setMovie(null); setErr(false);
    loadSvga(g.animationUrl!).then((m) => alive && setMovie(m)).catch(() => alive && setErr(true));
    return () => { alive = false; };
  }, [g.id, on]); // eslint-disable-line react-hooks/exhaustive-deps
  if (g.animationUrl && g.animFormat === "webp" && !reduced)
    return (
      <View testID="gift-preview" accessibilityLabel={t("gifts.preview")} style={{ height: 150, alignItems: "center", justifyContent: "center", borderRadius: R.md, backgroundColor: "rgba(18,12,30,0.6)" }}>
        <Image key={g.id} source={{ uri: giftAsset(g.animationUrl) ?? "" }} style={{ width: 136, height: 136 }} contentFit="contain" autoplay cachePolicy="memory-disk" />
      </View>
    );
  if (!on) return null;
  return (
    <View testID="gift-preview" accessibilityLabel={t("gifts.preview")} style={{ height: 150, alignItems: "center", justifyContent: "center", borderRadius: R.md, backgroundColor: "rgba(18,12,30,0.6)" }}>
      {err ? <Txt variant="muted">{t("gifts.loadFailed")}</Txt> : movie ? <SvgaView key={g.id} movie={movie} box={{ width: Math.min(280, win.width - 64), height: 140 }} loop sound={false} /> : <Loading />}
    </View>
  );
}

/** اختيار هدية وإرسالها — الخادم يتحقق من الرصيد ويمنع التكرار بمفتاح idempotency (نفس منطق الويب) */
export function GiftPicker({ receiverId, receiverName, liveId, postId, storyId, conversationId, voiceRoomId, gameRoomId, onClose, onSent }: { receiverId: string; receiverName?: string; liveId?: string; postId?: string; storyId?: string; conversationId?: string; voiceRoomId?: string; gameRoomId?: string; onClose: () => void; onSent?: (balance: number) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const fx = useFx();
  const { reduced } = useMotion();
  const { user } = useAuth();
  const gifts = useAsync(() => api<{ items: Gift[] }>("/gifts"), []);
  const wallet = useAsync(() => api<{ wallet: { coins: number } }>("/wallet"), []);
  const [sel, setSel] = useState<Gift | null>(null);
  const [qty, setQty] = useState(1);
  const [cat, setCat] = useState("all");
  const cats = useMemo(() => ["all", ...new Set((gifts.data?.items ?? []).map((g) => g.category))], [gifts.data]);
  const pick = (g: Gift) => { setSel(g); setErr(null); if (g.animFormat === "svga") preloadSvga(g.animationUrl); if (g.fullscreen) setQty(1); };
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key, setKey] = useState(uuid);
  const balance = wallet.data?.wallet.coins ?? 0;
  const total = sel ? sel.priceCoins * qty : 0;
  const send = async () => {
    if (!sel) return;
    setBusy(true); setErr(null);
    try {
      const r = await api<{ balance: number; transaction: { id: string } }>("/gifts/send", { body: { giftId: sel.id, receiverId, quantity: qty, liveId, postId, storyId, conversationId, voiceRoomId, gameRoomId, idempotencyKey: key } });
      // الهدايا المتحركة تؤكد الإرسال بالمسرح نفسه؛ الرسالة تُغني عنها الهدايا البسيطة فقط (وتغطي اسم المرسل)
      if (!sel.animationUrl || reduced) toast(t("gifts.sent"));
      // المرسل يرى التأثير فوراً؛ وحين يصله حدث الغرفة أو رسالة المحادثة نفسها لا يتكرر (المعرّف = رقم المعاملة)
      fx.play({ id: r.transaction.id, gift: sel, quantity: qty, coins: sel.priceCoins * qty, sender: user ? { id: user.id, displayName: user.displayName, avatarUrl: user.avatarUrl } : undefined, receiver: receiverName ? { id: receiverId, displayName: receiverName } : undefined, receiverId });
      setKey(uuid());
      onSent?.(r.balance);
      onClose();
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  const name = (g: Gift) => g.name[locale as keyof Loc] ?? g.name.en;
  return (
    <Sheet title={receiverName ? `${t("live.gifts")} · ${receiverName}` : t("live.gifts")} onClose={onClose}>
      <Row style={{ justifyContent: "space-between" }}>
        <Txt variant="muted">{t("wallet.coins")}</Txt>
        <Row gap={0.5}><Icon name="coin" size={16} color={C.gold} /><Txt variant="bold">{fmtNum(balance, locale)}</Txt></Row>
      </Row>
      {cats.length > 2 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: S(0.75) }}>
          {cats.map((c) => <Chip key={c} label={c === "all" ? t("gifts.all") : t(`gifts.cat.${c}`)} active={cat === c} onPress={() => setCat(c)} />)}
        </ScrollView>
      )}
      {gifts.error ? <ErrorState error={gifts.error} onRetry={gifts.reload} /> : gifts.loading && !gifts.data ? <Loading /> : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: S(1) }}>
          {(gifts.data?.items ?? []).filter((g) => cat === "all" || g.category === cat).map((g, i) => {
            const on = sel?.id === g.id;
            return (
              <Appear key={g.id} index={i} kind="zoom" style={{ width: "22%", flexGrow: 1, maxWidth: "25%" }}>
                <Pressy testID={`gift-${g.slug}`} onPress={() => pick(g)} haptics="select" scaleTo={0.92} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${name(g)} ${g.priceCoins}`}
                  style={{ alignItems: "center", gap: 2, paddingVertical: S(1), paddingHorizontal: 2, borderRadius: R.md, borderWidth: 1.5, borderColor: on ? C.violet : RARITY_TINT[g.rarity] ? hexA(RARITY_TINT[g.rarity], 0.6) : C.border, backgroundColor: on ? C.purpleSoft : C.surface2 }}>
                  {RARITY_ORDER.indexOf(g.rarity) >= 2 && <Txt variant="faint" numberOfLines={1} style={{ position: "absolute", top: 2, start: 4, fontSize: 9, color: RARITY_TINT[g.rarity] ?? C.violet }}>{t(`gifts.rarity.${g.rarity}`)}</Txt>}
                  <Pop active={on} on="activate"><Image source={{ uri: giftIcon(g.iconUrl) }} style={{ width: 40, height: 40 }} contentFit="contain" /></Pop>
                  <Txt variant="small" numberOfLines={1} style={{ textAlign: "center" }}>{name(g)}</Txt>
                  <Row gap={0.25}><Icon name="coin" size={12} color={C.gold} /><Txt variant="faint">{fmtNum(g.priceCoins, locale)}</Txt></Row>
                </Pressy>
              </Appear>
            );
          })}
        </View>
      )}
      {sel && <GiftPreview g={sel} />}
      {gifts.data?.items.some((g) => g.source === "noto") && <Txt variant="small" style={{ textAlign: "center", color: C.faint }} testID="gift-credit">{t("gifts.credit")}</Txt>}
      {sel && (
        <Row style={{ justifyContent: "space-between" }}>
          <Row gap={0.75}>{(sel.fullscreen ? [1] : [1, 5, 10]).map((q) => <Chip key={q} label={`×${q}`} active={qty === q} onPress={() => setQty(q)} />)}</Row>
          <Txt variant="small">{t("common.total")}: <Txt variant="bold">{fmtNum(total, locale)}</Txt></Txt>
        </Row>
      )}
      {err && <Notice text={err} />}
      {sel && total > balance && (
        <Pressable onPress={() => { onClose(); router.push("/wallet"); }} accessibilityRole="link">
          <Notice kind="info" text={`${t("errors.insufficient_funds")} — ${t("wallet.recharge")}`} />
        </Pressable>
      )}
      <Button testID="gift-send" title={t("common.send")} icon="gift" loading={busy} disabled={!sel || busy || total > balance} onPress={send} full />
    </Sheet>
  );
}
