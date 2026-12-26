/**
 * تسجيل الجهاز لإشعارات الهاتف:
 *  - الأساس: Expo Push Token (الخادم يرسل عبر Expo Push Service، وExpo يسلّم إلى FCM بمفتاح FCM V1 المرفوع في Expo).
 *    يتطلب google-services.json عند البناء (متغير GOOGLE_SERVICES_JSON في EAS) ومعرّف مشروع EAS.
 *  - احتياط: إن تعذّر رمز Expo يُسجَّل رمز FCM/APNs الأصلي، والخادم يرسل إليه مباشرة.
 * رمز واحد فقط لكل جهاز: عند تغيّر الرمز يُحذف القديم من الحساب كي لا يصل الإشعار مرتين.
 * إن لم يُهيأ المزود يفشل التسجيل بصمت ويبقى التطبيق يعمل بإشعارات داخلية فقط.
 */
import { useEffect } from "react";
import { Platform } from "react-native";
import Constants from "expo-constants";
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
    return { shouldShowBanner: !call, shouldShowList: !call, shouldPlaySound: !call, shouldSetBadge: false };
  },
});

const K = "whsto.pushToken";
/**
 * قناة المكالمات بنغمة رنين كاملة (28 ثانية). المعرّف جديد لأن Android يثبّت صوت القناة عند إنشائها أول مرة،
 * والخادم يستخدمها فقط للأجهزة التي أعلنت وجودها عند التسجيل (الإصدارات القديمة تبقى على calls).
 */
const CALL_CHANNEL = "calls_ring";
/** الرمز المسجّل في الخادم خلال هذه الجلسة: لا نعيد إرساله إن لم يتغير */
let registered: string | null = null;
async function register(token: string) {
  if (registered === token) return;
  await api("/me/push-tokens", { body: { token, platform: Platform.OS === "ios" ? "ios" : "android", ...(Platform.OS === "android" ? { callChannel: CALL_CHANNEL } : {}) } });
  registered = token;
  const old = await store.get(K);
  if (old && old !== token) await api("/me/push-tokens", { method: "DELETE", body: { token: old } }).catch(() => {});
  await store.set(K, token);
}

/**
 * مزامنة واحدة في كل مرة. مهم: على Android يستدعي getExpoPushTokenAsync داخلياً getDevicePushTokenAsync،
 * وكل استدعاء له يُطلق حدث addPushTokenListener بالرمز نفسه. لو أعاد المستمع المزامنة بلا قيد لدخلنا
 * حلقة لا تنتهي (كانت تُرسل عشرات الطلبات في الثانية إلى /me/push-tokens فيرد الخادم 429 على كل شيء).
 */
let syncing: Promise<void> | null = null;
let lastDevice: string | null = null;
function syncToken(): Promise<void> {
  if (syncing) return syncing;
  syncing = (async () => {
    try { const { token } = await currentPushToken(); await register(token); }
    finally { syncing = null; }
  })();
  return syncing;
}
/** حدث تغيّر رمز الجهاز: نتصرف فقط إن تغيّر الرمز فعلاً، ونتجاهل الأحداث الناتجة عن مزامنتنا نحن */
function onDeviceToken(ev: { data?: unknown }) {
  const d = typeof ev?.data === "string" ? ev.data : null;
  if (syncing || !d || d === lastDevice) { if (d) lastDevice = d; return; }
  lastDevice = d;
  syncToken().catch(() => {});
}

const projectId = (): string | undefined =>
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;

/** Expo Push Token أولاً، ثم الرمز الأصلي إن فشل (مثلاً بلا اتصال بخدمة Expo) */
export async function currentPushToken(): Promise<{ token: string; kind: "expo" | "native" }> {
  try {
    const pid = projectId();
    if (pid) {
      const tk = await Notifications.getExpoPushTokenAsync({ projectId: pid });
      if (tk.data) return { token: tk.data, kind: "expo" };
    }
  } catch (e) { console.warn("[push] expo token failed, using native:", (e as Error).message); }
  const tk = await Notifications.getDevicePushTokenAsync();
  if (typeof tk.data !== "string") throw new Error("no_device_token");
  return { token: tk.data, kind: "native" };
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
  await N.deleteNotificationChannelAsync("calls").catch(() => {});
  await N.setNotificationChannelAsync(CALL_CHANNEL, {
    name: name("calls"), importance: N.AndroidImportance.MAX, sound: "call_ring.mp3", enableVibrate: true, vibrationPattern: [0, 600, 400, 600, 400, 600],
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
        await syncToken();
      } catch (e) { console.warn("[push] registration skipped:", (e as Error).message); }
    })();
    // تغيّر رمز FCM (نادر): نعيد اشتقاق رمز Expo منه بدل تسجيل الرمز الأصلي فيتكرر الجهاز
    const tokenSub = Notifications.addPushTokenListener(onDeviceToken);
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
  registered = null;
}
