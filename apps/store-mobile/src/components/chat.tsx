import { Image } from "expo-image";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { FlatList, Pressable, Text, TextInput, View } from "react-native";
import type { Chat, ChatMessage } from "@whsto/store-api";
import { dateTime, isGone, pick } from "@whsto/store-shared";
import { useAction } from "../lib/hooks";
import { useT } from "../lib/i18n";
import { useFresh } from "../lib/live";
import { FONT, PAD, useC } from "../lib/theme";
import { Btn, ErrorNote, IconBtn, Load, Note, Screen, Txt } from "./ui";

type Page = { items: ChatMessage[]; nextCursor: string | null; chat: Chat | null };
type Asked = { id: string; title: string };
export function Face({ name, pic, size = 44 }: { name: string; pic: string | null; size?: number }) {
  return <View aria-hidden style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: "#2a1a4d", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>{pic ? <Image source={pic} contentFit="cover" style={{ width: size, height: size }} /> : <Text style={{ fontFamily: FONT.sign, fontSize: size / 2, color: "#ffe2a3" }}>{[...name.trim()][0]}</Text>}</View>;
}
/** محادثة واحدة، للزبون والبائع. تُقرأ من الخادم دائماً، والإشعار اللحظي يقول «اقرأ» فقط */
export function Thread({ me, title, load, send, read, match, right, intro, about, locked }: { me: "customer" | "seller"; title: string; load(cursor?: string): Promise<Page>; send(body: string, productId?: string): Promise<{ message: ChatMessage }>; read(): Promise<unknown>; match(h: { storeId: string; chatId: string }): boolean; right?(c: Chat, set: (c: Chat) => void): ReactNode; intro?: string; about?: Asked; locked?: boolean }) {
  const { t, lang, rtl } = useT(), c = useC(), [items, setItems] = useState<ChatMessage[]>(), [chat, setChat] = useState<Chat | null>(null), [older, setOlder] = useState<string | null>(null), [error, setError] = useState<unknown>(), [text, setText] = useState(""), [drop, setDrop] = useState(false), ask = drop ? undefined : about;
  const first = useRef(true), on = useRef(true), io = useRef({ load, read });
  useEffect(() => { io.current = { load, read }; });
  // الأحدث أولاً: القائمة مقلوبة
  const merge = (list: ChatMessage[]) => setItems((p) => [...new Map([...(p ?? []), ...list].map((m) => [m.id, m])).values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  const pull = useCallback(async () => {
    try {
      const d = await io.current.load(); if (!on.current) return;
      merge(d.items); setChat(d.chat); setError(undefined); if (first.current) { first.current = false; setOlder(d.nextCursor); }
      if (d.chat?.unread) await io.current.read();
    } catch (e) { if (on.current && (first.current || isGone(e))) setError(e); }
  }, []);
  useEffect(() => { on.current = true; const id = setTimeout(() => void pull(), 0); return () => { on.current = false; clearTimeout(id); }; }, [pull]);
  useFresh(pull, match);
  const more = useAction(async () => { if (!older) return; const d = await load(older); merge(d.items); setOlder(d.nextCursor); });
  const go = useAction(async () => { const body = text.trim(); if (!body) return; const r = await send(body, ask?.id); setText(""); setDrop(true); merge([r.message]); void pull(); });
  const mine = items?.find((m) => m.by === me);
  return <Screen raw title={title} right={chat && right?.(chat, setChat)}>{!items ? <Load of={{ data: undefined, error, reload: pull }}>{() => null}</Load> : <>
    <FlatList style={{ flex: 1 }} inverted={!!items.length} data={items} keyExtractor={(m) => m.id} contentContainerStyle={{ padding: PAD, gap: 12 }} keyboardShouldPersistTaps="handled" ListEmptyComponent={intro ? <Txt center dim style={{ paddingVertical: 32 }}>{intro}</Txt> : undefined} ListFooterComponent={older ? <View style={{ gap: 8 }}><ErrorNote error={more.error} /><Btn title={t("chat.older")} busy={more.busy} onPress={() => void more.run()} /></View> : undefined}
      renderItem={({ item: m }) => { const my = m.by === me; return <View style={{ alignSelf: my ? "flex-end" : "flex-start", maxWidth: "85%", gap: 2 }}>
        {m.product && <Pressable accessibilityRole="link" onPress={() => router.push(`/p/${m.product!.id}`)}><Txt size={14} color={c.main} style={{ textDecorationLine: "underline" }}>{pick(m.product.title, lang)}</Txt></Pressable>}
        <View style={{ backgroundColor: my ? c.main : c.street, borderRadius: 18, borderBottomEndRadius: my ? 4 : 18, borderBottomStartRadius: my ? 18 : 4, paddingHorizontal: 14, paddingVertical: 8 }}><Txt color={my ? c.onMain : c.ink}>{m.body}</Txt></View>
        <Txt size={12} dim style={my ? { textAlign: rtl ? "left" : "right" } : undefined}>{dateTime(m.createdAt, lang)}{m === mine ? `، ${t(chat?.seenAt && chat.seenAt >= m.createdAt ? "chat.seen" : "chat.sent")}` : ""}</Txt></View>; }} />
    <View style={{ borderTopWidth: 1, borderColor: c.line, padding: 10, gap: 8 }}>{locked || chat?.blocked ? <Note>{t("chat.blocked")}</Note> : <>
      {ask && <View style={{ flexDirection: "row", alignItems: "center" }}><Txt size={14} style={{ flex: 1 }}>{t("chat.about", { name: ask.title })}</Txt><IconBtn name="x" label={t("c.remove")} onPress={() => setDrop(true)} /></View>}<ErrorNote error={go.error} />
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}><TextInput accessibilityLabel={t("chat.write")} placeholder={t("chat.write")} placeholderTextColor={c.dim} multiline maxLength={2000} value={text} onChangeText={setText} style={{ flex: 1, minHeight: 48, maxHeight: 140, borderWidth: 1.5, borderColor: c.line, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, color: c.ink, fontFamily: FONT[400], fontSize: 16, textAlign: rtl ? "right" : "left" }} /><Btn kind="main" title={t("chat.send")} busy={go.busy} disabled={!text.trim()} onPress={() => void go.run()} /></View></>}</View></>}</Screen>;
}
export function ChatRow({ chat: x, me, onPress }: { chat: Chat; me: "customer" | "seller"; onPress(): void }) {
  const { t, lang } = useT(), c = useC(), who = me === "customer" ? { name: x.store.name, pic: x.store.logoUrl } : { name: x.customer.displayName, pic: x.customer.avatarUrl };
  return <Pressable accessibilityRole="link" accessibilityLabel={`${who.name}${x.unread ? `، ${t("chat.unread")}` : ""}`} onPress={onPress} style={({ pressed }) => ({ flexDirection: "row", gap: 12, alignItems: "center", paddingVertical: 12, borderBottomWidth: 1, borderColor: c.line, opacity: pressed ? 0.7 : 1 })}><Face {...who} /><View style={{ flex: 1 }}><Txt w={700} numberOfLines={1}>{who.name}</Txt><Txt numberOfLines={1} dim={!x.unread} w={x.unread ? 700 : 400}>{x.last.by === me ? t("chat.you", { text: x.last.text }) : x.last.text}</Txt><Txt size={12} dim>{dateTime(x.last.at, lang)}</Txt></View>{x.unread && <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: c.main }} />}</Pressable>;
}
