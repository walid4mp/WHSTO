import { Alert, Platform } from "react-native";
export function confirm(message: string, ok: string, cancel: string): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(globalThis.confirm?.(message) ?? false);
  return new Promise((done) => Alert.alert(ok, message, [{ text: cancel, style: "cancel", onPress: () => done(false) }, { text: ok, onPress: () => done(true) }], { cancelable: true, onDismiss: () => done(false) }));
}
