import http2 from "node:http2";
import { eq, inArray } from "drizzle-orm";
import { importPKCS8, SignJWT } from "jose";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";

/**
 * إشعارات الهاتف الفورية:
 *  - Android: عبر Firebase Cloud Messaging HTTP v1 (يتطلب FCM_PROJECT_ID و GOOGLE_APPLICATION_CREDENTIALS).
 *  - iOS: مباشرة عبر APNs HTTP/2 برمز JWT (يتطلب APNS_KEY_ID و APNS_TEAM_ID و APNS_PRIVATE_KEY و APPLE_BUNDLE_ID).
 * بدون إعداد المزوّد: لا يُرسل شيء لتلك المنصة (الإشعارات داخل التطبيق تبقى تعمل عبر Socket.IO).
 */
type Loc = "ar" | "en" | "fr";
const L = (ar: string, en: string, fr: string) => ({ ar, en, fr });
const LABELS: Record<string, Record<Loc, string>> = {
  follow: L("بدأ متابعتك", "started following you", "a commencé à vous suivre"),
  follow_request: L("طلب متابعتك", "requested to follow you", "demande à vous suivre"),
  like: L("أعجبه منشورك", "liked your post", "a aimé votre publication"),
  comment: L("علّق على منشورك", "commented on your post", "a commenté votre publication"),
  reply: L("ردّ على تعليقك", "replied to your comment", "a répondu à votre commentaire"),
  mention: L("أشار إليك", "mentioned you", "vous a mentionné"),
  message: L("أرسل لك رسالة", "sent you a message", "vous a envoyé un message"),
  friend_request: L("أرسل لك طلب صداقة", "sent you a friend request", "vous a envoyé une demande d'ami"),
  friend_accept: L("قبل طلب صداقتك", "accepted your friend request", "a accepté votre demande d'ami"),
  gift_received: L("أرسل لك هدية", "sent you a gift", "vous a envoyé un cadeau"),
  live_started: L("بدأ بثاً مباشراً", "started a live stream", "a lancé un direct"),
  live_guest_invite: L("دعاك للظهور كضيف في بثه", "invited you to appear on their stream", "vous invite à apparaître dans son direct"),
  live_invite: L("دعاك إلى بث خاص", "invited you to a private stream", "vous invite à un direct privé"),
  live_battle: L("يتحداك في مبارزة بث", "challenged you to a stream battle", "vous défie en battle de direct"),
  call_missed: L("مكالمة فائتة", "missed call", "appel manqué"),
  call_incoming: L("يتصل بك الآن", "is calling you", "vous appelle"),
  room_invite: L("دعاك إلى غرفة صوتية", "invited you to a voice room", "vous a invité dans un salon vocal"),
  game_invite: L("دعاك إلى مباراة", "challenged you to a game", "vous a défié à un jeu"),
  recharge: L("تمت إضافة الرصيد إلى محفظتك", "Coins were added to your wallet", "Des pièces ont été ajoutées à votre portefeuille"),
  verification: L("تحديث على طلب التوثيق", "Update on your verification request", "Mise à jour de votre demande de vérification"),
  security: L("تنبيه أمني على حسابك", "Security alert on your account", "Alerte de sécurité sur votre compte"),
  other: L("لديك إشعار جديد", "You have a new notification", "Vous avez une nouvelle notification"),
};

/** نص الإشعار بلغة المستخدم — لا يتضمن أي محتوى خاص (مثل نص الرسالة) */
export function buildPushContent(type: string, locale: string | null | undefined, actorName?: string | null) {
  const loc: Loc = locale === "en" || locale === "fr" ? locale : "ar";
  const label = (LABELS[type] ?? LABELS.other)[loc];
  return { title: "WHSTO", body: actorName ? `${actorName} ${label}` : label };
}

let apnsJwt: { token: string; at: number } | null = null;
/** JWT لـ APNs (ES256) — صالح ساعة، نجدده كل 50 دقيقة */
export async function apnsAuthToken(keyPem: string, keyId: string, teamId: string, now = Date.now()) {
  if (apnsJwt && now - apnsJwt.at < 50 * 60_000) return apnsJwt.token;
  const key = await importPKCS8(keyPem.replace(/\\n/g, "\n"), "ES256");
  const token = await new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: keyId }).setIssuer(teamId).setIssuedAt(Math.floor(now / 1000)).sign(key);
  apnsJwt = { token, at: now };
  return token;
}

function apnsSend(host: string, deviceToken: string, jwt: string, topic: string, payload: unknown): Promise<{ status: number; reason?: string }> {
  return new Promise((resolve, reject) => {
    const client = http2.connect(host);
    client.on("error", reject);
    const req = client.request({ ":method": "POST", ":path": `/3/device/${deviceToken}`, authorization: `bearer ${jwt}`, "apns-topic": topic, "apns-push-type": "alert", "content-type": "application/json" });
    let status = 0, body = "";
    req.on("response", (h) => { status = Number(h[":status"]); });
    req.setEncoding("utf8");
    req.on("data", (c) => { body += c; });
    req.on("end", () => { client.close(); let reason: string | undefined; try { reason = JSON.parse(body).reason; } catch { /* بلا جسم */ } resolve({ status, reason }); });
    req.on("error", (e) => { client.close(); reject(e); });
    req.end(JSON.stringify(payload));
  });
}

/**
 * هل رفض FCM الرمز نفسه نهائياً؟ (عندها يُحذف من قاعدة البيانات)
 * ‏404/UNREGISTERED: التطبيق أُزيل أو انتهى الرمز. ‏400 لا يُعدّ موتاً للرمز إلا إذا كانت الرسالة عن رمز التسجيل،
 * لأن 400 يصدر أيضاً عند خطأ في صيغة الرسالة من جهتنا — ولا يجوز أن يمسح ذلك رموز كل المستخدمين.
 */
export function fcmTokenIsDead(status: number, body: unknown): boolean {
  const err = (body as { error?: { message?: string; details?: Array<{ errorCode?: string }> } } | null)?.error;
  if (!err) return false;
  if (err.details?.some((d) => d.errorCode === "UNREGISTERED")) return true;
  return status === 400 && /registration token/i.test(err.message ?? "");
}

export async function sendPush(userId: string, n: { id?: string; type: string; actorId?: string | null; entityType?: string | null; entityId?: string | null }) {
  const tokens = await db.select().from(schema.pushTokens).where(eq(schema.pushTokens.userId, userId));
  if (!tokens.length) return;
  const [u] = await db.select({ locale: schema.users.locale }).from(schema.users).where(eq(schema.users.id, userId));
  const [actor] = n.actorId ? await db.select({ name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, n.actorId)) : [];
  const content = buildPushContent(n.type, u?.locale, actor?.name);
  const data = { type: n.type, notificationId: n.id ?? "", entityType: n.entityType ?? "", entityId: n.entityId ?? "" };
  const dead: string[] = [];

  // ── Android (FCM) ──
  const android = tokens.filter((t) => t.platform === "android");
  const project = process.env.FCM_PROJECT_ID;
  if (android.length && project && process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    const { GoogleAuth } = await import("google-auth-library");
    const access = await new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/firebase.messaging"] }).getAccessToken();
    for (const t of android) {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, {
        method: "POST", headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
        body: JSON.stringify({ message: { token: t.token, notification: content, data, android: { priority: "high", notification: { color: "#7652D6" } } } }),
      });
      if (!res.ok && fcmTokenIsDead(res.status, await res.json().catch(() => null))) dead.push(t.id);
    }
  }

  // ── iOS (APNs) ──
  const ios = tokens.filter((t) => t.platform === "ios");
  if (ios.length && config.APNS_KEY_ID && config.APNS_TEAM_ID && config.APNS_PRIVATE_KEY && config.APPLE_BUNDLE_ID) {
    const jwt = await apnsAuthToken(config.APNS_PRIVATE_KEY, config.APNS_KEY_ID, config.APNS_TEAM_ID);
    const host = config.APNS_PRODUCTION === "true" ? "https://api.push.apple.com" : "https://api.sandbox.push.apple.com";
    for (const t of ios) {
      const r = await apnsSend(host, t.token, jwt, config.APPLE_BUNDLE_ID, { aps: { alert: content, sound: "default" }, ...data });
      if (r.status === 410 || (r.status === 400 && r.reason === "BadDeviceToken")) dead.push(t.id);
    }
  }
  if (dead.length) await db.delete(schema.pushTokens).where(inArray(schema.pushTokens.id, dead));
}
