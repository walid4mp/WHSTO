/** أجزاء شاشة المحادثة في التطبيق (مطابقة لـ apps/web/src/components/chat/ChatParts.tsx) */
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import { api, uploadUri, waitReady } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { useAsync } from "../../lib/useAsync";
import { fileFromAsset } from "../../lib/media";
import { convName, type Conv } from "../../lib/chat";
import { BG_ANIMS, BG_COLORS, BG_GRADIENTS, BG_PRESETS, ChatBackground } from "../../lib/chatBg";
import { MESSAGE_TONES, playSound, type MessageTone } from "../../lib/tones";
import { C, FONT, R, S } from "../../lib/theme";
import { Avatar, Button, Chip, Loading, Row, Sheet, Txt, useToast } from "../ui";
import { Icon } from "../Icon";

type Msg = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export const QUICK_REACTIONS = ["❤️", "😂", "😮", "😢", "🙏", "👍"];

/** شارات التفاعل تحت الفقاعة: العدد لكل رمز، والضغط يبدّل تفاعلك */
export function Reactions({ m, me, onToggle, mine }: { m: Msg; me?: string; onToggle: (emoji: string) => void; mine?: boolean }) {
  const list: Array<{ userId: string; type: string }> = m.reactions ?? [];
  if (!list.length) return null;
  const groups = new Map<string, { n: number; mine: boolean }>();
  for (const r of list) { const g = groups.get(r.type) ?? { n: 0, mine: false }; g.n++; if (r.userId === me) g.mine = true; groups.set(r.type, g); }
  return (
    <View testID="msg-reactions" style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: -6, alignSelf: mine ? "flex-end" : "flex-start", paddingHorizontal: 6 }}>
      {[...groups].map(([e, g]) => (
        <Pressable key={e} onPress={() => onToggle(e)} accessibilityRole="button" accessibilityState={{ selected: g.mine }} accessibilityLabel={`${e} ${g.n}`}
          style={{ flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 6, height: 24, borderRadius: 12, backgroundColor: g.mine ? C.purple + "55" : C.surface2, borderWidth: 1, borderColor: g.mine ? C.purple : C.border }}>
          <Txt style={{ fontSize: 13 }}>{e}</Txt>{g.n > 1 && <Txt variant="faint" style={{ fontFamily: FONT.bold }}>{g.n}</Txt>}
        </Pressable>
      ))}
    </View>
  );
}

/** ✓ أُرسلت، ✓✓ قُرئت (حين يتجاوز وقت قراءة طرف آخر وقت الرسالة؛ يحترم إعداد إيصالات القراءة على الخادم) */
/** حالة الرسالة: قيد الإرسال ← أُرسلت ✓ ← وصلت ✓✓ ← قُرئت ✓✓ (ملونة) */
export function Ticks({ m, readers, delivered = [] }: { m: Msg & { pending?: boolean; failed?: string | null }; readers: Array<string | null>; delivered?: Array<string | null> }) {
  const { t } = useI18n();
  if (m.failed) return <View testID="tick-failed" accessibilityLabel={t("chat.failed")}><Icon name="alert" size={14} color="#FF8A8A" /></View>;
  if (m.pending) return <View testID="tick-pending" accessibilityLabel={t("chat.sending")}><Icon name="clock" size={13} color="#E8E0FF" /></View>;
  const at = new Date(m.createdAt).getTime();
  const read = readers.some((r) => r && new Date(r).getTime() >= at);
  const got = read || delivered.some((r) => r && new Date(r).getTime() >= at);
  const id = read ? "tick-read" : got ? "tick-delivered" : "tick-sent";
  return <View testID={id} accessibilityLabel={read ? t("chat.read") : got ? t("chat.delivered") : t("chat.sent")}><Icon name={got ? "check-double" : "check"} size={14} color={read ? "#7FE3FF" : "#E8E0FF"} /></View>;
}

export type MenuAction = "reply" | "thread" | "bookmark" | "copy" | "edit" | "pin" | "forward" | "select" | "info" | "report" | "deleteMe" | "deleteAll";
/** قائمة الرسالة (ضغط مطوّل): تفاعلات سريعة + إجراءات */
export function MessageMenu({ m, canEdit, onReact, onAction, onClose }: { m: Msg; canEdit: boolean; onReact: (e: string) => void; onAction: (a: MenuAction) => void; onClose: () => void }) {
  const { t } = useI18n();
  type It = [MenuAction, string, string, boolean?];
  const mx = m as { ephemeral?: unknown; threadRootId?: string | null; thread?: { count: number } | null; bookmarked?: boolean; location?: { live?: boolean } };
  const canFwd = m.kind !== "system" && m.kind !== "gift" && m.kind !== "poll" && !mx.ephemeral && !(m.kind === "location" && mx.location?.live);
  // ثلاث مجموعات: سريعة، تنظيم، ثم حساسة (إبلاغ/حذف) بفاصل
  const groups: It[][] = [
    [
      ["reply", "reply", t("chat.reply")],
      ...(m.body ? [["copy", "copy", t("chat.copy")] as It] : []),
      ...(canFwd ? [["forward", "forward", t("chat.forward")] as It] : []),
      ...(canEdit ? [["edit", "edit", t("chat.edit")] as It] : []),
    ],
    [
      ...(!mx.ephemeral && !mx.threadRootId && m.kind !== "call" ? [["thread", "chat", mx.thread?.count ? t("tools.viewThread") : t("tools.replyThread")] as It] : []),
      ["pin", "pin", m.pinned ? t("chat.unpin") : t("chat.pin")],
      ...(!mx.ephemeral && m.kind !== "call" ? [["bookmark", "bookmark", mx.bookmarked ? t("tools.unbookmark") : t("tools.bookmark")] as It] : []),
      ["select", "check", t("cmp.select")],
      ["info", "info", t("cmp.info")],
    ],
    [
      ...(!m.mine ? [["report", "flag", t("cmp.report"), true] as It] : []),
      ["deleteMe", "trash", t("chat.deleteMe"), true],
      ...(m.mine ? [["deleteAll", "trash", t("chat.deleteAll"), true] as It] : []),
    ],
  ];
  return (
    <Sheet onClose={onClose} title={t("chat.actions")}>
      <View testID="msg-menu" style={{ gap: S(1) }}>
        <Row accessibilityLabel={t("chat.react")} style={{ justifyContent: "space-between", backgroundColor: C.surface2, borderRadius: R.pill, padding: S(0.75) }}>
          {QUICK_REACTIONS.map((e) => (
            <Pressable key={e} testID={`react-${e}`} onPress={() => { onReact(e); onClose(); }} accessibilityRole="button" accessibilityLabel={e} hitSlop={4}
              style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? C.surface3 : "transparent", transform: [{ scale: pressed ? 1.2 : 1 }] })}>
              <Txt style={{ fontSize: 26 }}>{e}</Txt>
            </Pressable>
          ))}
        </Row>
        {groups.filter((g) => g.length).map((g, gi) => (
          <View key={gi} testID="menu-group" style={gi ? { borderTopWidth: 1, borderTopColor: C.border, paddingTop: S(0.5) } : undefined}>
            {g.map(([a, icon, label, danger]) => (
              <Pressable key={a} testID={`menu-${a}`} onPress={() => { onClose(); onAction(a); }} accessibilityRole="menuitem"
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: S(1.5), minHeight: 48, paddingHorizontal: S(1), borderRadius: R.md, backgroundColor: pressed ? C.surface2 : "transparent" })}>
                <Icon name={icon} size={20} color={danger ? C.danger : C.text} /><Txt style={{ color: danger ? C.danger : C.text, fontFamily: FONT.semibold }}>{label}</Txt>
              </Pressable>
            ))}
          </View>
        ))}
      </View>
    </Sheet>
  );
}

/** إعادة توجيه رسالة إلى حتى 5 محادثات */
export function ForwardSheet({ messageIds, onClose, onDone }: { messageIds: string[]; onClose: () => void; onDone?: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const list = useAsync(() => api<{ items: Conv[] }>("/conversations"), []);
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    // عدة رسائل محددة تُرسل بترتيبها
    try { for (const mid of messageIds) await api(`/messages/${mid}/forward`, { body: { conversationIds: sel } }); toast(t("chat.forwarded")); onDone?.(); onClose(); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("chat.forwardTo")} onClose={onClose}>
      {list.loading && !list.data ? <Loading /> : list.data?.items.map((c) => {
        const on = sel.includes(c.id);
        return (
          <Pressable key={c.id} testID="forward-item" disabled={!on && sel.length >= 5} onPress={() => setSel((s) => (on ? s.filter((x) => x !== c.id) : [...s, c.id]))}
            accessibilityRole="checkbox" accessibilityState={{ checked: on }} style={{ flexDirection: "row", alignItems: "center", gap: S(1.5), paddingVertical: S(0.75), opacity: !on && sel.length >= 5 ? 0.5 : 1 }}>
            <Avatar uri={c.avatarUrl ?? c.members[0]?.avatarUrl} name={convName(c)} size={40} />
            <Txt variant="bold" numberOfLines={1} style={{ flex: 1 }}>{convName(c)}</Txt>
            <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: on ? C.purple : C.border, backgroundColor: on ? C.purple : "transparent", alignItems: "center", justifyContent: "center" }}>{on && <Icon name="check" size={14} color="#fff" />}</View>
          </Pressable>
        );
      })}
      <Button testID="forward-send" icon="forward" title={`${t("chat.forward")}${sel.length ? ` (${sel.length})` : ""}`} disabled={!sel.length} loading={busy} onPress={go} />
    </Sheet>
  );
}

const DISAPPEAR: Array<[number, string]> = [[0, "dOff"], [3600, "dHour"], [86400, "dDay"], [604800, "dWeek"]];

function Swatch({ value, on, onPress, label, children, bg }: { value: string | null; on: boolean; onPress: () => void; label: string; children?: React.ReactNode; bg?: string }) {
  return (
    <Pressable testID={`bg-${value ?? "none"}`} onPress={onPress} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={label}
      style={{ width: 52, height: 52, borderRadius: R.md, overflow: "hidden", borderWidth: on ? 3 : 1, borderColor: on ? C.gold : C.border, backgroundColor: bg ?? C.surface2, alignItems: "center", justifyContent: "center" }}>
      {children}
    </Pressable>
  );
}

/** إعدادات المحادثة الخاصة بي: الخلفية (معاينة قبل التطبيق)، نغمة المحادثة، والرسائل المؤقتة */
export function ChatSettings({ conv, onClose, onSaved, extra }: { conv: Msg; onClose: () => void; onSaved: () => void; extra?: React.ReactNode }) {
  const { t } = useI18n();
  const toast = useToast();
  const [bg, setBg] = useState<string | null>(conv.me?.background ?? null);
  const [photo, setPhoto] = useState<{ id: string; url: string } | null>(conv.me?.background?.startsWith("media:") && conv.me?.backgroundUrl ? { id: conv.me.background.slice(6), url: conv.me.backgroundUrl } : null);
  const [tone, setTone] = useState<MessageTone | null>(conv.me?.tone ?? null);
  const [dis, setDis] = useState<number>(conv.disappearingSeconds ?? 0);
  const [busy, setBusy] = useState(false);
  const pick = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { toast(t("mobile.photosDenied")); return; }
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85 });
    if (res.canceled || !res.assets?.length) return;
    setBusy(true);
    try {
      const up = await uploadUri(fileFromAsset(res.assets[0]), { purpose: "message", private: "true" });
      const m = up.media.status === "ready" ? up.media : await waitReady(up.media.id);
      const url = m.urls.lg ?? m.urls.md ?? Object.values(m.urls)[0];
      setPhoto({ id: m.id, url }); setBg(`media:${m.id}`);
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true);
    try { await api(`/conversations/${conv.id}/me`, { method: "PATCH", body: { background: bg, tone } }); toast(t("chat.bgSaved")); onSaved(); onClose(); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const setDisappear = async (s: number) => {
    const prev = dis; setDis(s);
    try { await api(`/conversations/${conv.id}`, { method: "PATCH", body: { disappearingSeconds: s } }); onSaved(); } catch (e) { setDis(prev); toast(errorText(e, t)); }
  };
  const label = (k: string) => <Txt variant="faint" style={{ marginTop: S(0.5) }}>{k}</Txt>;
  const grid = (children: React.ReactNode) => <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: S(1) }}>{children}</ScrollView>;
  return (
    <Sheet title={t("chat.chatOptions")} onClose={onClose}>
      <View testID="chat-settings" style={{ gap: S(1) }}>
        <Txt variant="bold">{t("chat.bg")}</Txt>
        <Txt variant="faint">{t("chat.bgOnlyYou")}</Txt>
        <View testID="bg-preview" accessibilityLabel={t("chat.bgPreview")} style={{ height: 130, borderRadius: R.lg, overflow: "hidden", backgroundColor: C.bg, borderWidth: 1, borderColor: C.border, padding: S(1.5), justifyContent: "space-between" }}>
          <ChatBackground value={bg} mediaUrl={photo && bg === `media:${photo.id}` ? photo.url : null} />
          <View style={{ alignSelf: "flex-start", backgroundColor: C.surface2, borderRadius: R.lg, paddingHorizontal: S(1.5), paddingVertical: S(0.75) }}><Txt>{t("chat.bgPreview")}</Txt></View>
          <View style={{ alignSelf: "flex-end", backgroundColor: C.purple, borderRadius: R.lg, paddingHorizontal: S(1.5), paddingVertical: S(0.75) }}><Txt style={{ color: "#fff" }}>WHSTO ✨</Txt></View>
        </View>
        {label(t("chat.bgPresets"))}
        {grid(<>
          <Swatch value={null} on={bg === null} onPress={() => setBg(null)} label={t("chat.bgReset")}><Icon name="block" size={20} color={C.muted} /></Swatch>
          {Object.keys(BG_PRESETS).map((k) => <Swatch key={k} value={`preset:${k}`} on={bg === `preset:${k}`} onPress={() => setBg(`preset:${k}`)} label={k}><ChatBackground value={`preset:${k}`} /></Swatch>)}
        </>)}
        {label(t("chat.bgAnimated"))}
        {grid(BG_ANIMS.map((k) => <Swatch key={k} value={`anim:${k}`} on={bg === `anim:${k}`} onPress={() => setBg(`anim:${k}`)} label={k}><ChatBackground value={`anim:${k}`} /><Icon name="spark" size={14} color="#fff" /></Swatch>))}
        {label(t("chat.bgColors"))}
        {grid(BG_COLORS.map((c) => <Swatch key={c} value={`color:${c}`} on={bg === `color:${c}`} onPress={() => setBg(`color:${c}`)} label={c} bg={c} />))}
        {label(t("chat.bgGradients"))}
        {grid(BG_GRADIENTS.map(([a, b]) => <Swatch key={a} value={`gradient:${a},${b}`} on={bg === `gradient:${a},${b}`} onPress={() => setBg(`gradient:${a},${b}`)} label={`${a}-${b}`}><LinearGradient colors={[a, b]} style={{ position: "absolute", inset: 0 }} /></Swatch>))}
        <Row style={{ flexWrap: "wrap" }}>
          <Button small kind="secondary" icon="image" title={t("chat.bgPhoto")} onPress={pick} disabled={busy} />
          <Button small kind="ghost" icon="refresh" title={t("chat.bgReset")} onPress={() => setBg(null)} />
        </Row>
        <Txt variant="bold" style={{ marginTop: S(1) }}>{t("chat.chatTone")}</Txt>
        <Row style={{ flexWrap: "wrap" }} testID="chat-tone">
          <Chip label={t("chat.toneDefault")} active={tone === null} onPress={() => setTone(null)} />
          {MESSAGE_TONES.map((k) => <Chip key={k} label={t(`chat.tone_${k}`)} active={tone === k} onPress={() => { setTone(k); if (k !== "none") playSound(`msg-${k}`); }} />)}
        </Row>
        <Txt variant="bold" style={{ marginTop: S(1) }}>{t("chat.disappearing")}</Txt>
        <Row style={{ flexWrap: "wrap" }}>
          {DISAPPEAR.map(([s, k]) => <Chip key={s} label={t(`chat.${k}`)} active={dis === s} onPress={() => setDisappear(s)} />)}
        </Row>
        {extra}
        <Button testID="chat-settings-save" title={t("chat.apply")} loading={busy} onPress={save} style={{ marginTop: S(1) }} />
      </View>
    </Sheet>
  );
}
