import { Pressable, View } from "react-native";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAsync } from "../lib/useAsync";
import { C, R, S } from "../lib/theme";
import { ErrorState, Loading, Txt } from "./ui";
import { Icon } from "./Icon";

type MyPost = { id: string; body: string | null; type: string; visibility: string };

/** اختيار منشور عام واحد من منشوراتي (ترويج منشور، المشاركة في مسابقة) */
export function PostPicker({ value, onChange, emptyText }: { value: string; onChange: (id: string) => void; emptyText: string }) {
  const { user } = useAuth();
  const posts = useAsync(() => api<{ items: MyPost[] }>(`/users/${user!.id}/posts`), [user?.id]);
  if (posts.error) return <ErrorState error={posts.error} onRetry={posts.reload} />;
  if (!posts.data) return <Loading />;
  const list = posts.data.items.filter((p) => p.visibility === "public");
  if (list.length === 0) return <Txt variant="muted">{emptyText}</Txt>;
  return (
    <View style={{ gap: S(0.75) }}>
      {list.slice(0, 20).map((p) => {
        const on = value === p.id;
        return (
          <Pressable key={p.id} onPress={() => onChange(p.id)} accessibilityRole="radio" accessibilityState={{ checked: on }}
            style={{ flexDirection: "row", alignItems: "center", gap: S(1), padding: S(1.25), borderRadius: R.md, borderWidth: 1, borderColor: on ? C.purple : C.border, backgroundColor: on ? C.purpleSoft : C.surface2 }}>
            <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? C.violet : C.faint, backgroundColor: on ? C.violet : "transparent", alignItems: "center", justifyContent: "center" }}>{on && <Icon name="check" size={14} color="#fff" />}</View>
            <Txt variant="small" numberOfLines={2} style={{ flex: 1 }}>{(p.body || p.type).slice(0, 90)}</Txt>
          </Pressable>
        );
      })}
    </View>
  );
}
