import type React from "react";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Pressable, ScrollView, TextInput, View, type TextInputProps } from "react-native";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { textDir } from "../../lib/textDir";
import { Avatar, Row, Txt, Verified } from "../ui";
import { C, FONT, R, S } from "../../lib/theme";

type U = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType?: string | null };
export type ComposerHandle = { get: () => string; set: (v: string, focus?: boolean) => void; clear: () => void; focus: () => void };

/**
 * حقل كتابة بإشارات @: يقترح الأشخاص (الأصدقاء والمتابَعون أولاً) مع الصورة والاسم أثناء الكتابة،
 * والاختيار يُدرج @اسم_المستخدم. الحقل غير متحكَّم فيه حتى لا تضيع حروف لوحة المفاتيح العربية.
 */
export const MentionComposer = forwardRef<ComposerHandle, { onChange?: (v: string) => void; testID?: string } & Pick<TextInputProps, "placeholder" | "maxLength" | "accessibilityLabel">>(
  function MentionComposer({ onChange, testID, ...rest }, ref) {
    const { t, rtl } = useI18n();
    const input = useRef<React.ComponentRef<typeof TextInput>>(null);
    const value = useRef("");
    const cursor = useRef(0);
    const [seed, setSeed] = useState({ key: 0, value: "" });
    const [dir, setDir] = useState<"rtl" | "ltr">(rtl ? "rtl" : "ltr");
    const [q, setQ] = useState<string | null>(null);
    const [items, setItems] = useState<U[] | null>(null);
    const set = (v: string, focus = false) => {
      value.current = v; cursor.current = v.length; setDir(textDir(v, rtl)); setSeed((s) => ({ key: s.key + 1, value: v })); setQ(null); onChange?.(v);
      if (focus) setTimeout(() => input.current?.focus(), 60);
    };
    useImperativeHandle(ref, () => ({ get: () => value.current, set, clear: () => { value.current = ""; setQ(null); input.current?.clear(); onChange?.(""); }, focus: () => input.current?.focus() }));
    const detect = () => {
      const before = value.current.slice(0, cursor.current);
      const m = /(^|[\s(])@([a-zA-Z0-9_.]{1,32})$/.exec(before);
      setQ(m ? m[2] : null);
    };
    useEffect(() => {
      if (!q) { setItems(null); return; }
      let live = true;
      const tm = setTimeout(() => { api<{ items: U[] }>("/mentions/search", { query: { q } }).then((r) => { if (live) setItems(r.items); }, () => {}); }, 200);
      return () => { live = false; clearTimeout(tm); };
    }, [q]);
    const pick = (u: U) => {
      const before = value.current.slice(0, cursor.current), after = value.current.slice(cursor.current);
      const nb = before.replace(/@([a-zA-Z0-9_.]{1,32})$/, `@${u.username} `);
      set(nb + after.replace(/^\S*/, ""), true);
    };
    return (
      <View style={{ flex: 1, minWidth: 0 }}>
        {q && items && (
          <View testID="mention-suggest" style={{ position: "absolute", bottom: "100%", start: 0, end: 0, marginBottom: S(1), maxHeight: 220, borderRadius: R.md, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, overflow: "hidden", zIndex: 10 }}>
            {items.length === 0 ? <Txt variant="muted" style={{ padding: S(1.5) }}>{t("cm.noMatches")}</Txt> : (
              <ScrollView keyboardShouldPersistTaps="always">
                {items.map((u) => (
                  <Pressable key={u.id} testID="mention-option" onPress={() => pick(u)} accessibilityRole="button" accessibilityLabel={`${t("cm.mentionSearch")}: ${u.displayName}`}
                    style={({ pressed }) => ({ paddingHorizontal: S(1.5), paddingVertical: S(1), backgroundColor: pressed ? C.surface2 : undefined })}>
                    <Row gap={1}>
                      <Avatar uri={u.avatarUrl} name={u.displayName} size={32} userId={u.id} open={false} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Row gap={0.5}><Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{u.displayName}</Txt><Verified type={u.verifiedType} size={13} /></Row>
                        <Txt variant="faint" numberOfLines={1}>@{u.username}</Txt>
                      </View>
                    </Row>
                  </Pressable>
                ))}
              </ScrollView>
            )}
          </View>
        )}
        <TextInput key={seed.key} ref={input} testID={testID} defaultValue={seed.value} multiline placeholderTextColor={C.faint} {...rest}
          onChangeText={(v) => { value.current = v; cursor.current = v.length; const d = textDir(v, rtl); if (d !== dir) setDir(d); onChange?.(v); detect(); }}
          onSelectionChange={(e) => { cursor.current = e.nativeEvent.selection.end; detect(); }}
          style={{ minHeight: 44, maxHeight: 120, color: C.text, fontSize: 16, fontFamily: FONT.regular, backgroundColor: C.surface2, borderRadius: R.lg, paddingHorizontal: S(2), paddingVertical: S(1.25), textAlign: dir === "rtl" ? "right" : "left", writingDirection: dir }} />
      </View>
    );
  });
