/**
 * تسجيل الجهاز لإشعارات الهاتف:
 *  - Android: رمز FCM (يتطلب google-services.json عند البناء).
 *  - iOS: رمز APNs الأصلي، والخادم يرسل إليه مباشرة عبر APNs.
 * إن لم يُهيأ المزود يفشل التسجيل بصمت ويبقى التطبيق يعمل بإشعارات داخلية فقط.
 */
import { useEffect } from "react";
import { Platform } from "react-native";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router, type Href } from "expo-router";
import { api } from "./api";
import { store } from "./storage";
import { notificationHref } from "./links";

Notifications.setNotificationHandler({
  // المكالمة الواردة والتطبيق مفتوح: شاشة الرنين داخل التطبيق تكفي، ويبقى صوت الإشعار
  handleNotification: async (n) => {
    const call = n.request.content.data?.type === "call_incoming";
    return { shouldShowBanner: !call, shouldShowList: !call, shouldPlaySound: true, shouldSetBadge: false };
  },
});

const K = "whsto.pushToken";
async function register(token: string) {
  await api("/me/push-tokens", { body: { token, platform: Platform.OS === "ios" ? "ios" : "android" } });
  await store.set(K, token);
}

function routeFor(data: Record<string, unknown> | undefined): Href | null {
  if (!data) return "/notifications";
  return notificationHref({ type: String(data.type ?? ""), entityType: data.entityType ? String(data.entityType) : null, entityId: data.entityId ? String(data.entityId) : null }) ?? "/notifications";
}

export function usePushRegistration(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !Device.isDevice) return;
    let alive = true;
    (async () => {
      try {
        if (Platform.OS === "android") await Notifications.setNotificationChannelAsync("default", { name: "WHSTO", importance: Notifications.AndroidImportance.HIGH, lightColor: "#7652D6" });
        let perm = await Notifications.getPermissionsAsync();
        if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
        if (!perm.granted || !alive) return;
        const t = await Notifications.getDevicePushTokenAsync();
        if (alive && typeof t.data === "string") await register(t.data);
      } catch (e) { console.warn("[push] registration skipped:", (e as Error).message); }
    })();
    const tokenSub = Notifications.addPushTokenListener((t) => { if (typeof t.data === "string") register(t.data).catch(() => {}); });
    const tapSub = Notifications.addNotificationResponseReceivedListener((r) => { const to = routeFor(r.notification.request.content.data); if (to) router.push(to); });
    // إن فُتح التطبيق من إشعار وهو مغلق
    const last = Notifications.getLastNotificationResponse();
    if (last) { const to = routeFor(last.notification.request.content.data); if (to) router.push(to); }
    return () => { alive = false; tokenSub.remove(); tapSub.remove(); };
  }, [enabled]);
}

/** قبل تسجيل الخروج: يُحذف رمز هذا الجهاز من الحساب */
export async function unregisterPush() {
  const token = await store.get(K);
  if (!token) return;
  await api("/me/push-tokens", { method: "DELETE", body: { token } }).catch(() => {});
  await store.del(K);
}
