import { Alert, Platform } from "react-native";
/** تأكيد قبل الإجراءات التي لا رجعة فيها (Alert على الجوال، confirm في معاينة الويب) */
export function confirmAction(title: string, message: string, ok: string, cancel: string): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(globalThis.confirm?.(`${title}\n\n${message}`) ?? false);
  return new Promise((resolve) => Alert.alert(title, message, [
    { text: cancel, style: "cancel", onPress: () => resolve(false) },
    { text: ok, style: "destructive", onPress: () => resolve(true) },
  ], { cancelable: true, onDismiss: () => resolve(false) }));
}
