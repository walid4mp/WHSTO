import { Linking, Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { typeOf, useVerificationTypes } from "../lib/verification";
import { C, S } from "../lib/theme";
import { Icon } from "./Icon";
import { Field, Txt } from "./ui";

export type PostLinkValue = { url: string; label: string };

/** هل يملك الحساب الحالي ميزة الرابط على الفيديو (توثيق فعّال يمنح videoLinks) */
export function useCanLinkVideos() {
  const { user } = useAuth();
  useVerificationTypes();
  return !!typeOf(user?.verifiedType)?.benefits.videoLinks;
}

/** حقلا الرابط في محرر الريلز/الفيديو؛ لغير الموثّقين تظهر الميزة مقفلة مع انتقال إلى صفحة التوثيق */
export function PostLinkFields({ value, onChange }: { value: PostLinkValue; onChange: (v: PostLinkValue) => void }) {
  const { t } = useI18n();
  const can = useCanLinkVideos();
  if (!can) return (
    <Pressable onPress={() => router.push("/verification")} accessibilityRole="link" style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: S(0.5) }} testID="post-link-locked">
      <Icon name="link" size={16} color={C.muted} /><Txt variant="muted">{t("postLink.add")} · {t("postLink.locked")}</Txt>
    </Pressable>
  );
  return (
    <View style={{ gap: S(0.75) }}>
      <Field label={t("postLink.add")} icon="link" placeholder={t("postLink.url")} autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={500} value={value.url} onChangeText={(url) => onChange({ ...value, url })} testID="post-link-url" />
      <Field placeholder={t("postLink.label")} maxLength={40} value={value.label} onChangeText={(label) => onChange({ ...value, label })} testID="post-link-label" />
    </View>
  );
}
export const linkBody = (v: PostLinkValue) => (v.url.trim() ? { link: { url: v.url.trim(), ...(v.label.trim() ? { label: v.label.trim() } : {}) } } : {});

/** زر الرابط على الريلز/الفيديو: يفتح في المتصفح (https فقط، يتحقق منه الخادم) */
export function PostLinkButton({ link, overlay }: { link?: { url: string; label: string | null } | null; overlay?: boolean }) {
  const { t } = useI18n();
  if (!link) return null;
  let host = "";
  try { host = new URL(link.url).hostname.replace(/^www\./, ""); } catch { return null; }
  if (!link.url.startsWith("https://")) return null;
  const fg = overlay ? "#fff" : C.text;
  return (
    <Pressable onPress={() => void Linking.openURL(link.url)} accessibilityRole="link" accessibilityLabel={`${link.label || t("postLink.visit")} ${host}`} testID="post-link"
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, alignSelf: overlay ? "flex-start" : "stretch", maxWidth: "100%", marginTop: S(0.75), paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12,
        backgroundColor: overlay ? (pressed ? "rgba(255,255,255,0.3)" : "rgba(255,255,255,0.18)") : pressed ? C.goldSoft : C.surface2 })}>
      <Icon name="link" size={16} color={fg} />
      <Text numberOfLines={1} style={{ color: fg, fontWeight: "700", flexShrink: 1 }}>{link.label || t("postLink.visit")}</Text>
      <Text numberOfLines={1} style={{ color: fg, opacity: 0.7, fontSize: 12, marginStart: "auto", flexShrink: 1 }}>{host}</Text>
    </Pressable>
  );
}
