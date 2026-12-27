import { useState } from "react";
import { Image, Pressable, View } from "react-native";
import { router, type Href } from "expo-router";
import { fmtDate, fmtNum } from "@whsto/i18n";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useLocalized } from "../lib/games";
import { giftAsset } from "../lib/svga";
import { useAsync } from "../lib/useAsync";
import { C, S } from "../lib/theme";
import { Avatar, Card, Chip, Empty, ErrorState, Loading, Row, Txt } from "./ui";

type Item = {
  id: string; quantity: number; coins: number; diamonds?: number; createdAt: string;
  gift: { id: string; slug: string; name: Record<string, string> | string; iconUrl: string | null };
  user: { id: string; username: string; displayName: string; avatarUrl?: string | null };
  liveId: string | null; voiceRoomId: string | null; gameRoomId: string | null; conversationId: string | null; postId: string | null; storyId: string | null;
};
function place(x: Item): { key: string; href: string | null } {
  if (x.conversationId) return { key: "chat", href: `/chat/${x.conversationId}` };
  if (x.postId) return { key: "post", href: `/post/${x.postId}` };
  if (x.storyId) return { key: "story", href: null };
  if (x.liveId) return { key: "live", href: `/live/${x.liveId}` };
  if (x.voiceRoomId) return { key: "voice", href: `/rooms/${x.voiceRoomId}` };
  if (x.gameRoomId) return { key: "game", href: `/games/rooms/${x.gameRoomId}` };
  return { key: "profile", href: null };
}

/** سجل الهدايا المرسلة والمستلمة (المستلم يرى الماس المضاف، والمرسل العملات المدفوعة) */
export function GiftHistory() {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const [dir, setDir] = useState<"received" | "sent">("received");
  const s = useAsync(() => api<{ items: Item[] }>(`/gifts/history?direction=${dir}`), [dir]);
  return (
    <View style={{ gap: S(1) }} testID="gift-history">
      <Row gap={0.75}>
        {(["received", "sent"] as const).map((k) => <Chip key={k} label={t(`giftLog.${k}`)} active={dir === k} onPress={() => setDir(k)} />)}
      </Row>
      {s.loading && !s.data ? <Loading /> : s.error ? <ErrorState error={s.error} onRetry={s.reload} /> : !s.data?.items.length ? <Empty icon="gift" title={t(dir === "sent" ? "giftLog.emptySent" : "giftLog.emptyReceived")} /> : (
        <Card style={{ padding: 0 }}>
          {s.data.items.map((x, i) => {
            const pl = place(x), icon = giftAsset(x.gift.iconUrl);
            return (
              <Pressable key={x.id} testID="gift-log-row" disabled={!pl.href} onPress={() => pl.href && router.push(pl.href as Href)}
                style={{ flexDirection: "row", alignItems: "center", gap: S(1.25), padding: S(1.5), borderTopWidth: i ? 1 : 0, borderTopColor: C.border }}>
                {icon ? <Image source={{ uri: icon }} style={{ width: 40, height: 40 }} /> : <Txt style={{ fontSize: 28 }}>🎁</Txt>}
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt variant="bold" numberOfLines={1}>{L(x.gift.name as never)}{x.quantity > 1 ? ` ×${fmtNum(x.quantity, locale)}` : ""}</Txt>
                  <Row gap={0.5}><Avatar uri={x.user.avatarUrl} name={x.user.displayName} size={18} /><Txt variant="small" numberOfLines={1}>{t(dir === "sent" ? "giftLog.to" : "giftLog.from")} {x.user.displayName}</Txt></Row>
                  <Txt variant="faint">{t(`giftLog.at.${pl.key}`)} · {fmtDate(x.createdAt, locale)}</Txt>
                </View>
                <Txt variant="bold" style={{ color: dir === "sent" ? C.danger : C.success }}>{dir === "sent" ? `−${fmtNum(x.coins, locale)} 🪙` : `+${fmtNum(x.diamonds ?? 0, locale)} 💎`}</Txt>
              </Pressable>
            );
          })}
        </Card>
      )}
    </View>
  );
}
