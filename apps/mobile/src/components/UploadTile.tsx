/** مربع معاينة لملف قيد الرفع: الصورة أو صورة الفيديو المصغرة، نسبة التقدم، وأزرار الإلغاء/الحذف وإعادة المحاولة */
import { Pressable, View } from "react-native";
import { Image } from "expo-image";
import { abs } from "../lib/api";
import { useI18n } from "../lib/i18n";
import type { UpItem } from "../lib/useUploads";
import { C, R } from "../lib/theme";
import { Txt } from "./ui";
import { Icon } from "./Icon";

export function UploadTile({ item, onRetry, onRemove, size = 96 }: { item: UpItem; onRetry: () => void; onRemove: () => void; size?: number }) {
  const { t } = useI18n();
  const busy = item.state === "preparing" || item.state === "uploading" || item.state === "processing";
  const pct = Math.round(item.progress * 100);
  const poster = item.file.kind === "video" ? abs(item.media?.urls?.poster) : undefined;
  const label = item.state === "uploading" ? t("upload.uploading", { p: pct })
    : item.state === "preparing" ? t("upload.preparing")
    : item.state === "processing" ? t("upload.processing")
    : item.state === "ready" ? t("upload.ready") : t("upload.failed");
  return (
    <View style={{ width: size, height: size, borderRadius: R.md, overflow: "hidden", backgroundColor: C.surface2, borderWidth: item.state === "error" ? 1.5 : 0, borderColor: C.danger }}
      accessible accessibilityLabel={`${item.file.kind === "video" ? t("upload.video") : t("upload.image")}: ${label}`}>
      {item.file.kind === "image" ? <Image source={{ uri: item.file.uri }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
        : poster ? <Image source={{ uri: poster }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
        : <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Icon name="video" size={30} color={C.muted} /></View>}
      {item.file.kind === "video" && <View style={{ position: "absolute", top: 4, start: 4, backgroundColor: "#0008", borderRadius: 10, padding: 3 }}><Icon name="play" size={12} color="#fff" fill /></View>}
      {item.state === "error" && (
        <Pressable onPress={onRetry} accessibilityRole="button" accessibilityLabel={t("upload.retry")} hitSlop={8}
          style={{ position: "absolute", top: size / 2 - 26, alignSelf: "center", backgroundColor: "#000b", borderRadius: 18, width: 36, height: 36, alignItems: "center", justifyContent: "center" }}>
          <Icon name="refresh" size={20} color="#fff" />
        </Pressable>
      )}
      <View style={{ position: "absolute", bottom: 0, start: 0, end: 0, backgroundColor: "#000a", paddingVertical: 2 }}>
        {busy && <View style={{ position: "absolute", top: 0, start: 0, height: 3, width: `${item.state === "processing" ? 100 : Math.max(4, pct)}%`, backgroundColor: item.state === "processing" ? C.gold : C.purple }} />}
        <Txt variant="faint" numberOfLines={1} style={{ textAlign: "center", color: item.state === "error" ? C.danger : "#fff", fontSize: 11 }}>{label}</Txt>
      </View>
      <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel={busy ? t("upload.cancel") : t("common.delete")} hitSlop={8}
        style={{ position: "absolute", top: 4, end: 4, backgroundColor: "#000a", borderRadius: 12, width: 24, height: 24, alignItems: "center", justifyContent: "center" }}>
        <Icon name="x" size={14} color="#fff" />
      </Pressable>
    </View>
  );
}
