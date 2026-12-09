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
import { useI18n } from "./i18n";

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
  return notificationHref({ type: String(data.type ?? ""), entityType: data.entityType ? String(data.entityType) : null, entityId: data.entityId ? String(data.entityId) : null, actor: data.actorUsername ? { username: String(data.actorUsername) } : null }) ?? "/notifications";
}

/** كل ضغطة على إشعار تُفتح مرة واحدة فقط (المستمع وفتح التطبيق المغلق قد يبلّغان عن الضغطة نفسها) */
const opened = new Set<string>();
function openResponse(r: Notifications.NotificationResponse) {
  const key = `${r.notification.request.identifier}:${r.actionIdentifier}`;
  if (opened.has(key)) return;
  opened.add(key);
  const to = routeFor(r.notification.request.content.data);
  if (to) router.push(to);
}

/**
 * قنوات Android تطابق ما يرسله الخادم (channelId): المكالمات بأعلى أهمية ونغمة رنين،
 * والرسائل والتفاعلات بأهمية عالية، والباقي في القناة العامة.
 */
async function ensureChannels(name: (k: string) => string) {
  if (Platform.OS !== "android") return;
  const N = Notifications;
  await N.setNotificationChannelAsync("calls", {
    name: name("calls"), importance: N.AndroidImportance.MAX, sound: "default", enableVibrate: true, vibrationPattern: [0, 600, 400, 600, 400, 600],
    lockscreenVisibility: N.AndroidNotificationVisibility.PUBLIC, lightColor: "#7652D6",
    audioAttributes: { usage: N.AndroidAudioUsage.NOTIFICATION_RINGTONE, contentType: N.AndroidAudioContentType.SONIFICATION },
  });
  await N.setNotificationChannelAsync("messages", { name: name("messages"), importance: N.AndroidImportance.HIGH, sound: "default", enableVibrate: true, lightColor: "#7652D6", lockscreenVisibility: N.AndroidNotificationVisibility.PRIVATE });
  await N.setNotificationChannelAsync("social", { name: name("social"), importance: N.AndroidImportance.HIGH, sound: "default", lightColor: "#7652D6", lockscreenVisibility: N.AndroidNotificationVisibility.PRIVATE });
  await N.setNotificationChannelAsync("default", { name: name("default"), importance: N.AndroidImportance.HIGH, sound: "default", lightColor: "#7652D6" });
}

export function usePushRegistration(enabled: boolean) {
  const { t } = useI18n();
  useEffect(() => {
    if (!enabled || !Device.isDevice) return;
    let alive = true;
    (async () => {
      try {
        await ensureChannels((k) => t(`mobile.channels.${k}`));
        let perm = await Notifications.getPermissionsAsync();
        if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
        if (!perm.granted || !alive) return;
        const tk = await Notifications.getDevicePushTokenAsync();
        if (alive && typeof tk.data === "string") await register(tk.data);
      } catch (e) { console.warn("[push] registration skipped:", (e as Error).message); }
    })();
    const tokenSub = Notifications.addPushTokenListener((tk) => { if (typeof tk.data === "string") register(tk.data).catch(() => {}); });
    const tapSub = Notifications.addNotificationResponseReceivedListener(openResponse);
    // فُتح التطبيق المغلق بالضغط على إشعار: نفتح الشاشة المعنية بعد تركيب التنقل، ثم نمسح الضغطة كي لا تتكرر
    const last = Notifications.getLastNotificationResponse();
    const timer = last ? setTimeout(() => { openResponse(last); Notifications.clearLastNotificationResponse(); }, 300) : null;
    return () => { alive = false; tokenSub.remove(); tapSub.remove(); if (timer) clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
}

/** قبل تسجيل الخروج: يُحذف رمز هذا الجهاز من الحساب */
export async function unregisterPush() {
  const token = await store.get(K);
  if (!token) return;
  await api("/me/push-tokens", { method: "DELETE", body: { token } }).catch(() => {});
  await store.del(K);
}
