import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
/** تخزين آمن: Keychain/Keystore على الجوال، و localStorage في معاينة الويب فقط */
const web = Platform.OS === "web";
export const store = {
  async get(k: string) { return web ? globalThis.localStorage?.getItem(k) ?? null : SecureStore.getItemAsync(k); },
  async set(k: string, v: string) { if (web) globalThis.localStorage?.setItem(k, v); else await SecureStore.setItemAsync(k, v); },
  async del(k: string) { if (web) globalThis.localStorage?.removeItem(k); else await SecureStore.deleteItemAsync(k); },
};
