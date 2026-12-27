import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router, type Href } from "expo-router";
import { useEffect } from "react";
import { Platform } from "react-native";
import { endpoints as E } from "@whsto/store-api";
import { noticeLink, translate, type Lang } from "@whsto/store-shared";
import { store } from "./api";
import { kv } from "./storage";

/**
 * إشعارات الهاتف عبر FCM مباشرة. تعمل في نسخة بُنيت مع google-services.json، وفي غيرها يبقى الإشعار داخل التطبيق فقط.
 * الخادم يعرف الجهاز برمزه، ويُحذف الرمز عند الخروج فلا تصل إشعارات حساب إلى من بعده.
 */
export type PushState = "on" | "off" | "none";
const K = "whsto.store.push", able = Platform.OS === "android" && Device.isDevice && Constants.expoConfig?.extra?.push === true;
if (able) Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) });

async function register(lang: Lang) {
  const I = Notifications.AndroidImportance;
  await Notifications.setNotificationChannelAsync("orders", { name: translate(lang, "push.orders"), importance: I.HIGH, lightColor: "#5b34c4" });
  await Notifications.setNotificationChannelAsync("messages", { name: translate(lang, "push.messages"), importance: I.HIGH, lightColor: "#5b34c4" });
  const token = await Notifications.getDevicePushTokenAsync().then((x) => String(x.data), () => null);
  if (!token) throw "push_off"; // نسخة بلا إعداد Firebase، أو هاتف بلا خدمات Google
  await store.call(E.savePush, { body: { token, locale: lang } }); await kv.set(K, token);
}
export async function pushState(): Promise<PushState> { return !able ? "none" : (await kv.get(K)) && (await Notifications.getPermissionsAsync()).granted ? "on" : "off"; }
export async function enablePush(lang: Lang) {
  if (!able) throw "push_off";
  let p = await Notifications.getPermissionsAsync();
  if (!p.granted && p.canAskAgain) p = await Notifications.requestPermissionsAsync();
  if (!p.granted) throw "push_denied";
  await register(lang);
}
/** ينجح ولو تعذّر إبلاغ الخادم: يكفي أن ينسى الجهاز رمزه، والخادم يحذف الرمز الميت */
export async function dropPush() { const token = await kv.get(K); if (!token) return; await kv.del(K); await store.call(E.removePush, { body: { token } }).catch(() => {}); await Notifications.unregisterForNotificationsAsync().catch(() => {}); }
export const disablePush = dropPush;

const opened = new Set<string>();
function open(r: Notifications.NotificationResponse) {
  const id = r.notification.request.identifier; if (opened.has(id)) return; opened.add(id);
  const d = (r.notification.request.content.data ?? {}) as Record<string, string>;
  router.push((noticeLink({ type: d.type ?? "", storeId: d.storeId || null, data: { orderId: d.orderId || undefined, chatId: d.chatId || undefined, productId: d.productId || undefined } }) ?? "/notifications") as Href);
}
export function usePush(userId: string | undefined, lang: Lang) {
  // من فعّلها سابقاً يُجدَّد رمزه ولغته عند كل فتح، بلا سؤال
  useEffect(() => { if (able && userId) void pushState().then((s) => (s === "on" ? register(lang) : undefined)).catch(() => {}); }, [userId, lang]);
  useEffect(() => {
    if (!able || !userId) return;
    const sub = Notifications.addNotificationResponseReceivedListener(open), last = Notifications.getLastNotificationResponse();
    const timer = last ? setTimeout(() => { open(last); Notifications.clearLastNotificationResponse(); }, 300) : undefined;
    return () => { sub.remove(); clearTimeout(timer); };
  }, [userId]);
}
