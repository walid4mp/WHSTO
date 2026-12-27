import { useState } from "react";
import { FlatList, Pressable, View } from "react-native";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/useAsync";
import { Avatar, Empty, Field, Loading, Row, Txt } from "./ui";
import { C, S } from "../lib/theme";

export type UserLite = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType?: string | null; planKey?: string | null };

export function UserSearch({ onPick, placeholder }: { onPick: (u: UserLite) => void; placeholder: string }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const res = useAsync(() => (q.trim().length >= 2 ? api<{ items: UserLite[] }>("/search/users", { query: { q: q.trim() } }) : Promise.resolve({ items: [] })), [q]);
  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: S(2) }}><Field placeholder={placeholder} value={q} onChangeText={setQ} autoCapitalize="none" autoFocus accessibilityLabel={placeholder} /></View>
      {res.loading && q.trim().length >= 2 ? <Loading /> : (
        <FlatList data={res.data?.items ?? []} keyExtractor={(u) => u.id} keyboardShouldPersistTaps="handled"
          ListEmptyComponent={q.trim().length >= 2 ? <Empty icon="search" title={t("explore.noResults")} /> : undefined}
          renderItem={({ item: u }) => (
            <Pressable onPress={() => onPick(u)} accessibilityRole="button" style={({ pressed }) => ({ padding: S(2), backgroundColor: pressed ? C.surface : "transparent" })}>
              <Row gap={1.5}><Avatar uri={u.avatarUrl} name={u.displayName} size={44} userId={u.id} open={false} /><View style={{ flex: 1 }}><Txt variant="bold">{u.displayName}</Txt><Txt variant="muted">@{u.username}</Txt></View></Row>
            </Pressable>
          )} />
      )}
    </View>
  );
}

