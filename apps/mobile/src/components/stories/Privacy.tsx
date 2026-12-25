import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { router } from "expo-router";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { useAsync } from "../../lib/useAsync";
import { C, S } from "../../lib/theme";
import { Avatar, Button, Chip, Field, Loading, Row, Sheet, SwitchRow, Txt, Verified, useToast } from "../ui";
import { Icon } from "../Icon";
import type { UserLite } from "./model";

export type Audience = "public" | "followers" | "friends" | "close_friends" | "private";
export type Privacy = { audience: Audience; customAudience: string[]; hiddenFrom: string[]; allowReplies: boolean; allowShare: boolean };
export const AUDIENCES: Audience[] = ["public", "followers", "friends", "close_friends", "private"];
const AUD_ICON: Record<Audience, string> = { public: "globe", followers: "users", friends: "heart", close_friends: "star", private: "lock" };

function useDebounced<T>(v: T, ms: number) {
  const [d, setD] = useState(v);
  useEffect(() => { const h = setTimeout(() => setD(v), ms); return () => clearTimeout(h); }, [v, ms]);
  return d;
}

/** بطاقات من اختيروا سابقاً (القصة المحفوظة تحمل المعرّفات فقط) */
export function useUsersByIds(ids: string[]) {
  const key = [...ids].sort().join(",");
  return useAsync(() => (key ? api<{ items: UserLite[] }>("/users-by-ids", { query: { ids: key } }) : Promise.resolve({ items: [] as UserLite[] })), [key]);
}

/** اختيار أشخاص بالبحث: «أشخاص محددون»، «إخفاء القصة عن»، والإشارة (single) */
export function PeoplePicker({ title, initial, single, onDone, onClose }: { title: string; initial: string[]; single?: boolean; onDone: (users: UserLite[]) => void; onClose: () => void }) {
  const { t } = useI18n();
  const known = useUsersByIds(initial);
  const [sel, setSel] = useState<UserLite[] | null>(initial.length ? null : []);
  useEffect(() => { if (sel === null && known.data) setSel(known.data.items); }, [known.data, sel]);
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim(), 300);
  const found = useAsync(() => (dq.length >= 1 ? api<{ items: UserLite[] }>("/search/users", { query: { q: dq } }) : Promise.resolve({ items: [] as UserLite[] })), [dq]);
  const list = sel ?? [];
  const has = (id: string) => list.some((u) => u.id === id);
  const toggle = (u: UserLite) => {
    if (single) { onDone([u]); onClose(); return; }
    setSel(has(u.id) ? list.filter((x) => x.id !== u.id) : [...list, u]);
  };
  const row = (u: UserLite) => (
    <Pressable key={u.id} onPress={() => toggle(u)} accessibilityRole={single ? "button" : "checkbox"} accessibilityState={single ? undefined : { checked: has(u.id) }} testID="people-row"
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: S(1.5), paddingVertical: S(1), borderRadius: 12, backgroundColor: pressed ? C.surface2 : "transparent" })}>
      <Avatar uri={u.avatarUrl} name={u.displayName} size={40} userId={u.id} open={false} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Row gap={0.5}><Txt variant="bold" numberOfLines={1}>{u.displayName}</Txt><Verified type={u.verifiedType} size={14} /></Row>
        <Txt variant="faint" numberOfLines={1}>@{u.username}</Txt>
      </View>
      {!single && <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: has(u.id) ? C.purple : C.border, backgroundColor: has(u.id) ? C.purple : "transparent", alignItems: "center", justifyContent: "center" }}>{has(u.id) && <Icon name="check" size={14} color="#fff" />}</View>}
    </Pressable>
  );
  const results = (found.data?.items ?? []).filter((u) => !has(u.id));
  return (
    <Sheet title={title} onClose={onClose}>
      <Field placeholder={t("stories.searchPeople")} accessibilityLabel={t("stories.searchPeople")} value={q} onChangeText={setQ} autoCapitalize="none" autoFocus icon="search" testID="people-search" />
      {sel === null ? <Loading /> : (
        <View>
          {!single && list.map(row)}
          {results.map(row)}
          {found.loading && !!dq && <Loading />}
          {!found.loading && !!dq && !results.length && <Txt variant="muted" style={{ textAlign: "center", padding: S(2) }}>{t("explore.noResults")}</Txt>}
        </View>
      )}
      {!single && <Button full icon="check" title={`${t("common.done")} · ${t("stories.peopleCount", { n: list.length })}`} onPress={() => { onDone(list); onClose(); }} testID="people-done" />}
    </Sheet>
  );
}

/** الجمهور والإخفاء والردود والمشاركة (عند الإنشاء وتعديل قصة منشورة) */
export function PrivacyFields({ value: v, onChange }: { value: Privacy; onChange: (p: Privacy) => void }) {
  const { t } = useI18n();
  const [pick, setPick] = useState<null | "custom" | "hide">(null);
  const set = (p: Partial<Privacy>) => onChange({ ...v, ...p });
  return (
    <View style={{ gap: S(1.5) }}>
      <View style={{ gap: S(1) }}>
        <Txt variant="label">{t("stories.audience")}</Txt>
        <Row gap={1} style={{ flexWrap: "wrap" }}>
          {AUDIENCES.map((a) => <Chip key={a} icon={AUD_ICON[a]} label={t(`stories.aud_${a}`)} active={v.audience === a} onPress={() => { set({ audience: a }); if (a === "private" && !v.customAudience.length) setPick("custom"); }} />)}
        </Row>
        {v.audience === "private" && <Button small kind="secondary" icon="users" title={`${t("stories.choosePeople")} · ${t("stories.peopleCount", { n: v.customAudience.length })}`} onPress={() => setPick("custom")} style={{ alignSelf: "flex-start" }} />}
        {v.audience === "close_friends" && (
          <Pressable onPress={() => router.push("/stories/close-friends")} accessibilityRole="link">
            <Txt variant="faint">{t("stories.closeFriendsSub")} <Txt variant="faint" style={{ color: C.violet }}>{t("stories.closeFriends")} ↗</Txt></Txt>
          </Pressable>
        )}
      </View>
      <Pressable onPress={() => setPick("hide")} accessibilityRole="button" testID="pick-hide" style={{ flexDirection: "row", alignItems: "center", gap: S(1), minHeight: 44 }}>
        <Icon name="eye" size={18} /><Txt style={{ flex: 1 }}>{t("stories.hideFrom")}</Txt>
        <Txt variant="faint">{v.hiddenFrom.length ? t("stories.peopleCount", { n: v.hiddenFrom.length }) : t("stories.nobody")}</Txt>
      </Pressable>
      <SwitchRow label={t("stories.allowReplies")} value={v.allowReplies} onChange={(x) => set({ allowReplies: x })} />
      <SwitchRow label={t("stories.allowShare")} value={v.allowShare} onChange={(x) => set({ allowShare: x })} />
      {pick === "custom" && <PeoplePicker title={t("stories.aud_private")} initial={v.customAudience} onDone={(u) => set({ customAudience: u.map((x) => x.id), ...(u.length ? {} : { audience: "followers" as Audience }) })} onClose={() => setPick(null)} />}
      {pick === "hide" && <PeoplePicker title={t("stories.hideFrom")} initial={v.hiddenFrom} onDone={(u) => set({ hiddenFrom: u.map((x) => x.id) })} onClose={() => setPick(null)} />}
    </View>
  );
}

/** تعديل إعدادات قصة منشورة (لصاحبها) */
export function StorySettingsSheet({ story, onClose, onSaved }: { story: { id: string; audience?: string; customAudience?: string[]; hiddenFrom?: string[]; allowReplies?: boolean; allowShare?: boolean }; onClose: () => void; onSaved: (p: Privacy) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [v, setV] = useState<Privacy>({
    audience: (story.audience as Audience) ?? "followers", customAudience: story.customAudience ?? [], hiddenFrom: story.hiddenFrom ?? [],
    allowReplies: story.allowReplies !== false, allowShare: story.allowShare !== false,
  });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api(`/stories/${story.id}`, { method: "PATCH", body: v.audience === "private" ? v : { ...v, customAudience: undefined } });
      toast(t("stories.saved")); onSaved(v); onClose();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("stories.settings")} onClose={onClose}>
      <PrivacyFields value={v} onChange={setV} />
      <Button full icon="check" title={t("common.save")} loading={busy} disabled={v.audience === "private" && !v.customAudience.length} onPress={save} testID="settings-save" />
    </Sheet>
  );
}
