import { useState } from "react";
import { Pressable, View } from "react-native";
import { Image } from "expo-image";
import { router } from "expo-router";
import { fmtNum } from "@whsto/i18n";
import { api } from "../lib/api";
import { WEB_URL } from "../lib/config";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/useAsync";
import { uuid } from "../lib/uuid";
import { C, R, S } from "../lib/theme";
import { Button, Chip, ErrorState, Loading, Notice, Row, Sheet, Txt, useToast } from "./ui";
import { Icon } from "./Icon";
import { Appear, Pop, Pressy, useFx } from "./motion";
import { haptic } from "../lib/motion";

type Loc = { ar: string; en: string; fr: string };
export type Gift = { id: string; slug: string; name: Loc; category: string; priceCoins: number; iconUrl: string; rarity: string };

/** أيقونات الهدايا ملفات ثابتة في موقع الويب؛ المسار النسبي يُكمَل بعنوانه */
export const giftIcon = (u?: string | null) => (!u ? undefined : /^https?:\/\//.test(u) ? u : `${WEB_URL}${u.startsWith("/") ? "" : "/"}${u}`);

/** اختيار هدية وإرسالها — الخادم يتحقق من الرصيد ويمنع التكرار بمفتاح idempotency (نفس منطق الويب) */
export function GiftPicker({ receiverId, liveId, postId, storyId, conversationId, voiceRoomId, gameRoomId, onClose, onSent }: { receiverId: string; liveId?: string; postId?: string; storyId?: string; conversationId?: string; voiceRoomId?: string; gameRoomId?: string; onClose: () => void; onSent?: (balance: number) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const fx = useFx();
  const gifts = useAsync(() => api<{ items: Gift[] }>("/gifts"), []);
  const wallet = useAsync(() => api<{ wallet: { coins: number } }>("/wallet"), []);
  const [sel, setSel] = useState<Gift | null>(null);
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key, setKey] = useState(uuid);
  const balance = wallet.data?.wallet.coins ?? 0;
  const total = sel ? sel.priceCoins * qty : 0;
  const send = async () => {
    if (!sel) return;
    setBusy(true); setErr(null);
    try {
      const r = await api<{ balance: number }>("/gifts/send", { body: { giftId: sel.id, receiverId, quantity: qty, liveId, postId, storyId, conversationId, voiceRoomId, gameRoomId, idempotencyKey: key } });
      toast(t("gifts.sent"));
      // في البث والغرف يصل التأثير للجميع عبر الحدث اللحظي؛ هنا (منشور، محادثة، ملف شخصي) يراه المرسل محلياً
      if (!liveId && !voiceRoomId && !gameRoomId) fx.gift({ icon: giftIcon(sel.iconUrl), title: `${name(sel)} ×${qty}` });
      else haptic.success();
      setKey(uuid());
      onSent?.(r.balance);
      onClose();
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  const name = (g: Gift) => g.name[locale as keyof Loc] ?? g.name.en;
  return (
    <Sheet title={t("live.gifts")} onClose={onClose}>
      <Row style={{ justifyContent: "space-between" }}>
        <Txt variant="muted">{t("wallet.coins")}</Txt>
        <Row gap={0.5}><Icon name="coin" size={16} color={C.gold} /><Txt variant="bold">{fmtNum(balance, locale)}</Txt></Row>
      </Row>
      {gifts.error ? <ErrorState error={gifts.error} onRetry={gifts.reload} /> : gifts.loading && !gifts.data ? <Loading /> : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: S(1) }}>
          {(gifts.data?.items ?? []).map((g, i) => {
            const on = sel?.id === g.id;
            return (
              <Appear key={g.id} index={i} kind="zoom" style={{ width: "30%", flexGrow: 1 }}>
                <Pressy onPress={() => setSel(g)} haptics="select" scaleTo={0.92} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${name(g)} ${g.priceCoins}`}
                  style={{ alignItems: "center", gap: 4, paddingVertical: S(1.25), borderRadius: R.md, borderWidth: 1.5, borderColor: on ? C.violet : C.border, backgroundColor: on ? C.purpleSoft : C.surface2 }}>
                  <Pop active={on} on="activate"><Image source={{ uri: giftIcon(g.iconUrl) }} style={{ width: 44, height: 44 }} contentFit="contain" /></Pop>
                  <Txt variant="small" numberOfLines={1} style={{ textAlign: "center" }}>{name(g)}</Txt>
                  <Row gap={0.25}><Icon name="coin" size={12} color={C.gold} /><Txt variant="faint">{fmtNum(g.priceCoins, locale)}</Txt></Row>
                </Pressy>
              </Appear>
            );
          })}
        </View>
      )}
      {sel && (
        <Row style={{ justifyContent: "space-between" }}>
          <Row gap={0.75}>{[1, 5, 10].map((q) => <Chip key={q} label={`×${q}`} active={qty === q} onPress={() => setQty(q)} />)}</Row>
          <Txt variant="small">{t("common.total")}: <Txt variant="bold">{fmtNum(total, locale)}</Txt></Txt>
        </Row>
      )}
      {err && <Notice text={err} />}
      {sel && total > balance && (
        <Pressable onPress={() => { onClose(); router.push("/wallet"); }} accessibilityRole="link">
          <Notice kind="info" text={`${t("errors.insufficient_funds")} — ${t("wallet.recharge")}`} />
        </Pressable>
      )}
      <Button title={t("common.send")} icon="gift" loading={busy} disabled={!sel || busy || total > balance} onPress={send} full />
    </Sheet>
  );
}
