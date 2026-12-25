import { useEffect, useState } from "react";
import { Pressable, ScrollView, TextInput, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { fmtDate } from "@whsto/i18n";
import { api, abs } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { EMOJI_CATS, emojisOf, pushRecentEmoji, recentEmoji } from "../../lib/emoji";
import { C, FONT, R, S } from "../../lib/theme";
import { Avatar, Loading, Row, Sheet, Txt, useToast } from "../ui";
import { Icon } from "../Icon";

type Msg = Record<string, any>;

/** عنصر في قائمة الإرفاق: لا يظهر إلا ما يعمل فعلاً في هذه المحادثة */
export type AttachItem = { key: string; icon: string; label: string; tone: [string, string]; onSelect: () => void; badge?: number };
export const TONES: Record<string, [string, string]> = {
  purple: ["#8B5CF6", "#6D28D9"], pink: ["#FF5E9A", "#E11D74"], blue: ["#4F8FF0", "#2563EB"], green: ["#34D399", "#059669"],
  amber: ["#FBBF24", "#D97706"], gold: ["#F5C451", "#C88A12"], teal: ["#2DD4BF", "#0F9488"], slate: ["#64748B", "#334155"],
  indigo: ["#818CF8", "#4F46E5"], cyan: ["#22D3EE", "#0891B2"],
};

/** قائمة (+): شبكة أيقونات ملوّنة في لوحة سفلية */
export function AttachSheet({ items, onClose }: { items: AttachItem[]; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Sheet title={t("cmp.attach")} onClose={onClose} scroll={false}>
      <View testID="attach-menu" style={{ flexDirection: "row", flexWrap: "wrap", rowGap: S(2), paddingBottom: S(1) }}>
        {items.map((it) => (
          <Pressable key={it.key} testID={`attach-${it.key}`} onPress={() => { onClose(); it.onSelect(); }} accessibilityRole="menuitem" accessibilityLabel={it.label}
            style={({ pressed }) => ({ width: "25%", alignItems: "center", gap: 6, opacity: pressed ? 0.7 : 1, transform: [{ scale: pressed ? 0.94 : 1 }] })}>
            <LinearGradient colors={it.tone} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: 54, height: 54, borderRadius: 27, alignItems: "center", justifyContent: "center" }}>
              <Icon name={it.icon} size={24} color="#fff" />
              {!!it.badge && <View style={{ position: "absolute", top: -2, end: -2, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.gold, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 }}><Txt style={{ fontSize: 11, color: "#1a1426", fontFamily: FONT.bold }}>{it.badge}</Txt></View>}
            </LinearGradient>
            <Txt variant="small" numberOfLines={2} style={{ textAlign: "center" }}>{it.label}</Txt>
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}

type Sticker = { id: string; url: string; packId: string };
type Pack = { id: string; name: string; coverUrl?: string | null; stickers: Sticker[] };
type Gif = { id: string; url: string; preview: string; width: number; height: number; title: string };

function Tab({ on, onPress, label, icon, testID }: { on: boolean; onPress: () => void; label: string; icon?: string; testID: string }) {
  return (
    <Pressable testID={testID} onPress={onPress} accessibilityRole="tab" accessibilityState={{ selected: on }}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: S(1.5), height: 36, borderRadius: 18, backgroundColor: on ? C.surface2 : "transparent" }}>
      {icon && <Icon name={icon} size={16} color={on ? C.text : C.muted} />}
      <Txt variant="small" style={{ color: on ? C.text : C.muted, fontFamily: FONT.semibold }}>{label}</Txt>
    </Pressable>
  );
}

/** لوحة التعبير: رموز، ملصقات المستخدم، و GIF فقط إن كان مزود GIF مضبوطاً على الخادم */
export function ExpressionSheet({ gifProvider, onEmoji, onSticker, onGif, onClose }: {
  gifProvider: string | null; onEmoji: (e: string) => void; onSticker: (s: Sticker) => Promise<boolean | void>; onGif: (g: Gif) => Promise<boolean | void>; onClose: () => void;
}) {
  const { t, locale, rtl } = useI18n();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<"emoji" | "stickers" | "gif">("emoji");
  const [recent, setRecent] = useState<string[]>([]);
  const [cat, setCat] = useState("smileys");
  const [stk, setStk] = useState<{ packs: Pack[]; recent: Sticker[] } | null | "error">(null);
  const [pack, setPack] = useState("recent");
  const [gq, setGq] = useState("");
  const [gifs, setGifs] = useState<Gif[] | null | "error">(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void recentEmoji().then((r) => { setRecent(r); if (r.length) setCat("recent"); }); }, []);
  useEffect(() => {
    if (tab !== "stickers" || stk) return;
    api<{ packs: Pack[]; recent: Sticker[] }>("/me/stickers").then((r) => { setStk(r); if (!r.recent.length && r.packs[0]) setPack(r.packs[0].id); }, () => setStk("error"));
  }, [tab, stk]);
  useEffect(() => {
    if (tab !== "gif" || !gifProvider) return;
    const tm = setTimeout(() => { setGifs(null); api<{ items: Gif[] }>("/gifs/search", { query: { q: gq.trim() || undefined, locale } }).then((r) => setGifs(r.items), () => setGifs("error")); }, gq ? 350 : 0);
    return () => clearTimeout(tm);
  }, [tab, gq, gifProvider, locale]);
  const pick = (e: string) => { void pushRecentEmoji(e).then(() => recentEmoji().then(setRecent)); onEmoji(e); };
  const run = async (f: () => Promise<boolean | void>) => { if (busy) return; setBusy(true); try { if ((await f()) !== false) onClose(); } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); } };
  const cell = Math.floor((Math.min(width, 520) - S(4)) / 8);
  const emojiList = cat === "recent" ? recent : emojisOf(EMOJI_CATS.find((c) => c.key === cat)?.list ?? "");
  const stickers = stk && stk !== "error" ? (pack === "recent" ? stk.recent : stk.packs.find((p) => p.id === pack)?.stickers ?? []) : [];
  const catBtn = (key: string, on: boolean, child: React.ReactNode, label: string, onPress: () => void) => (
    <Pressable key={key} onPress={onPress} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: on }}
      style={{ width: 38, height: 38, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: on ? C.surface2 : "transparent" }}>{child}</Pressable>
  );
  return (
    <Sheet title={t("cmp.expressions")} onClose={onClose} scroll={false}>
      <View testID="expr-panel" style={{ height: 380, gap: S(1) }}>
        <Row gap={0.5}>
          <Tab testID="expr-tab-emoji" on={tab === "emoji"} onPress={() => setTab("emoji")} label={t("cmp.emoji")} icon="smile" />
          <Tab testID="expr-tab-stickers" on={tab === "stickers"} onPress={() => setTab("stickers")} label={t("cmp.stickers")} icon="star" />
          {gifProvider && <Tab testID="expr-tab-gif" on={tab === "gif"} onPress={() => setTab("gif")} label="GIF" />}
        </Row>
        {tab === "emoji" && <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 2 }}>
            {recent.length > 0 && catBtn("recent", cat === "recent", <Icon name="clock" size={18} color={C.muted} />, t("cmp.recent"), () => setCat("recent"))}
            {EMOJI_CATS.map((c) => catBtn(c.key, cat === c.key, <Txt style={{ fontSize: 20 }}>{c.icon}</Txt>, t(`cmp.cat.${c.key}`), () => setCat(c.key)))}
          </ScrollView>
          <ScrollView testID="emoji-grid" contentContainerStyle={{ flexDirection: "row", flexWrap: "wrap" }}>
            {emojiList.map((e) => (
              <Pressable key={e} onPress={() => pick(e)} accessibilityRole="button" accessibilityLabel={e} style={({ pressed }) => ({ width: cell, height: cell, alignItems: "center", justifyContent: "center", borderRadius: 10, backgroundColor: pressed ? C.surface2 : "transparent" })}>
                <Txt style={{ fontSize: Math.min(28, cell * 0.62) }}>{e}</Txt>
              </Pressable>
            ))}
          </ScrollView>
        </>}
        {tab === "stickers" && (stk === null ? <Loading /> : stk === "error" ? <Txt variant="muted" style={{ textAlign: "center", marginTop: S(4) }}>{t("cmp.loadError")}</Txt> : <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 2 }}>
            {stk.recent.length > 0 && catBtn("recent", pack === "recent", <Icon name="clock" size={18} color={C.muted} />, t("cmp.recent"), () => setPack("recent"))}
            {stk.packs.filter((p) => p.stickers.length).map((p) => catBtn(p.id, pack === p.id, <Image source={{ uri: abs(p.coverUrl ?? p.stickers[0]?.url) }} style={{ width: 26, height: 26 }} contentFit="contain" />, p.name, () => setPack(p.id)))}
          </ScrollView>
          {stickers.length === 0 ? <Txt variant="muted" style={{ textAlign: "center", marginTop: S(4) }}>{t("cmp.noStickers")}</Txt> : (
            <ScrollView testID="sticker-grid" contentContainerStyle={{ flexDirection: "row", flexWrap: "wrap" }}>
              {stickers.map((s) => (
                <Pressable key={s.id} testID="sticker-item" disabled={busy} onPress={() => void run(() => onSticker(s))} accessibilityRole="button" accessibilityLabel={t("cmp.stickers")}
                  style={({ pressed }) => ({ width: "25%", aspectRatio: 1, padding: 6, borderRadius: 12, backgroundColor: pressed ? C.surface2 : "transparent" })}>
                  <Image source={{ uri: abs(s.url) }} style={{ flex: 1 }} contentFit="contain" />
                </Pressable>
              ))}
            </ScrollView>
          )}
        </>)}
        {tab === "gif" && gifProvider && <>
          <TextInput testID="gif-search" value={gq} onChangeText={setGq} placeholder={t("cmp.searchGif")} placeholderTextColor={C.faint} accessibilityLabel={t("cmp.searchGif")}
            style={{ height: 40, borderRadius: R.lg, backgroundColor: C.surface2, color: C.text, paddingHorizontal: S(1.5), textAlign: rtl ? "right" : "left" }} />
          {gifs === null ? <Loading /> : gifs === "error" ? <Txt variant="muted" style={{ textAlign: "center", marginTop: S(4) }}>{t("cmp.gifError")}</Txt>
            : gifs.length === 0 ? <Txt variant="muted" style={{ textAlign: "center", marginTop: S(4) }}>{t("chat.noResults")}</Txt>
            : <ScrollView testID="gif-grid" contentContainerStyle={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {gifs.map((g) => (
                  <Pressable key={g.id} testID="gif-item" disabled={busy} onPress={() => void run(() => onGif(g))} accessibilityRole="button" accessibilityLabel={g.title}
                    style={({ pressed }) => ({ width: "48.5%", aspectRatio: Math.max(0.6, g.width / Math.max(1, g.height)), borderRadius: 10, overflow: "hidden", opacity: pressed ? 0.7 : 1, backgroundColor: C.surface2 })}>
                    <Image source={{ uri: g.preview || g.url }} style={{ flex: 1 }} contentFit="cover" />
                  </Pressable>
                ))}
              </ScrollView>}
          <Txt variant="faint" style={{ textAlign: "center" }}>{t("cmp.poweredBy", { p: gifProvider === "giphy" ? "GIPHY" : "Tenor" })}</Txt>
        </>}
      </View>
    </Sheet>
  );
}

/** قائمة الأعلى (⋮) */
export function HeaderMenu({ items, onClose }: { items: { key: string; icon: string; label: string; onSelect: () => void; on?: boolean }[]; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Sheet title={t("cmp.more")} onClose={onClose}>
      <View testID="head-menu">
        {items.map((it) => (
          <Pressable key={it.key} testID={`head-${it.key}`} onPress={() => { onClose(); it.onSelect(); }} accessibilityRole="menuitem" accessibilityState={{ checked: it.on }}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: S(1.5), minHeight: 50, paddingHorizontal: S(1), borderRadius: R.md, backgroundColor: pressed ? C.surface2 : "transparent" })}>
            <Icon name={it.icon} size={20} color={it.on ? C.violet : C.text} /><Txt style={{ fontFamily: FONT.semibold, flex: 1 }}>{it.label}</Txt>
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}

/** معلومات الرسالة: وقت الإرسال والتعديل، ولرسائلي حالة كل عضو كما تسمح بها إعدادات خصوصيته */
export function MessageInfoSheet({ m, members, me, onClose }: { m: Msg; members: Record<string, any>[]; me?: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const at = new Date(m.createdAt).getTime();
  const others = members.filter((u) => u.id !== me);
  const row = (label: string, v: string) => <Row style={{ justifyContent: "space-between", paddingVertical: 6 }}><Txt variant="muted">{label}</Txt><Txt>{v}</Txt></Row>;
  return (
    <Sheet title={t("cmp.info")} onClose={onClose}>
      <View testID="msg-info" style={{ gap: S(0.5) }}>
        {row(t("cmp.sentAt"), fmtDate(m.createdAt, locale))}
        {!!m.editedAt && row(t("cmp.editedAt"), fmtDate(m.editedAt, locale))}
        {m.mine && others.map((u) => {
          const read = u.lastReadAt && new Date(u.lastReadAt).getTime() >= at ? u.lastReadAt : null;
          const del = u.lastDeliveredAt && new Date(u.lastDeliveredAt).getTime() >= at ? u.lastDeliveredAt : null;
          const st = read ? "read" : del ? "delivered" : "sent";
          return (
            <Row key={u.id} testID={`msg-info-row-${st}`} style={{ paddingVertical: S(0.5) }}>
              <Avatar uri={u.avatarUrl} name={u.displayName} size={32} />
              <Txt variant="bold" numberOfLines={1} style={{ flex: 1 }}>{u.displayName}</Txt>
              <Icon name={read || del ? "check-double" : "check"} size={14} color={read ? C.violet : C.muted} />
              <Txt variant="small" style={{ color: read ? C.violet : C.muted }}>{read ? `${t("cmp.readBy")} · ${fmtDate(read, locale)}` : del ? `${t("cmp.deliveredTo")} · ${fmtDate(del, locale)}` : t("cmp.notDelivered")}</Txt>
            </Row>
          );
        })}
        {m.mine && <Txt variant="faint">{t("cmp.receiptsNote")}</Txt>}
      </View>
    </Sheet>
  );
}

export const MSG_REPORT_REASONS = ["spam", "harassment", "hate", "violence", "nudity", "scam", "impersonation", "minor_safety", "other"] as const;
/** الإبلاغ عن رسالة عبر نظام البلاغات الموجود */
export function ReportSheet({ m, onClose }: { m: Msg; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const go = async (reason: string) => {
    setBusy(true);
    try { await api("/reports", { body: { targetType: "message", targetId: m.id, reason } }); toast(t("report.sent")); onClose(); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("cmp.reportTitle")} onClose={onClose}>
      <View testID="report-sheet">
        {MSG_REPORT_REASONS.map((r) => (
          <Pressable key={r} testID={`report-${r}`} disabled={busy} onPress={() => void go(r)} accessibilityRole="button"
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: S(1.5), minHeight: 48, paddingHorizontal: S(1), borderRadius: R.md, backgroundColor: pressed ? C.surface2 : "transparent" })}>
            <Icon name="flag" size={18} color={C.danger} /><Txt>{t(`report.reasons.${r}`)}</Txt>
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}
