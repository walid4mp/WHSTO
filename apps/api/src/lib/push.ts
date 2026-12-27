import http2 from "node:http2";
import { eq, inArray } from "drizzle-orm";
import { importPKCS8, SignJWT } from "jose";
import type { Message } from "firebase-admin/messaging";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";
import { messaging } from "./firebase.js";
import { isExpoToken, sendExpo, type ExpoMessage, type ExpoResult } from "./expo-push.js";

/**
 * إشعارات الهاتف الفورية:
 *  - Android: عبر Firebase Admin SDK (حساب الخدمة من Secret Files أو FIREBASE_SERVICE_ACCOUNT — انظر lib/firebase.ts).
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
  mention_comment: L("أشار إليك في تعليق", "mentioned you in a comment", "vous a mentionné dans un commentaire"),
  comment_like: L("تفاعل مع تعليقك", "reacted to your comment", "a réagi à votre commentaire"),
  repost: L("أعاد نشر منشورك", "reposted your post", "a republié votre publication"),
  creator_application: L("تحديث على طلب استوديو المبدعين", "Update on your Creator Studio application", "Mise à jour de votre candidature Creator Studio"),
  country_request: L("تحديث على طلب تغيير الدولة", "Update on your country change request", "Mise à jour de votre demande de changement de pays"),
  username_change: L("تحديث على طلب تغيير اسم المستخدم", "Update on your username change request", "Mise à jour de votre demande de changement de nom d'utilisateur"),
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
  story_reply: L("ردّ على قصتك", "replied to your story", "a répondu à votre story"),
  story_reaction: L("تفاعل مع قصتك", "reacted to your story", "a réagi à votre story"),
  relationship: L("أرسل لك طلب ارتباط", "sent you a relationship request", "vous a envoyé une demande de relation"),
  achievement: L("حصلت على إنجاز جديد", "You unlocked an achievement", "Vous avez débloqué un succès"),
  announcement: L("إعلان جديد من WHSTO", "New announcement from WHSTO", "Nouvelle annonce de WHSTO"),
  room_invite: L("دعاك إلى غرفة صوتية", "invited you to a voice room", "vous a invité dans un salon vocal"),
  game_invite: L("دعاك إلى مباراة", "challenged you to a game", "vous a défié à un jeu"),
  recharge: L("تمت إضافة الرصيد إلى محفظتك", "Coins were added to your wallet", "Des pièces ont été ajoutées à votre portefeuille"),
  verification: L("تحديث على طلب التوثيق", "Update on your verification request", "Mise à jour de votre demande de vérification"),
  friend_suggestion: L("قد تعرفه — اضغط لعرض ملفه", "is someone you may know", "est peut-être une connaissance"),
  contact_joined: L("من جهات اتصالك انضم إلى WHSTO", "from your contacts joined WHSTO", "de vos contacts a rejoint WHSTO"),
  payout: L("تحديث على طلب السحب", "Update on your payout request", "Mise à jour de votre demande de retrait"),
  support_reply: L("ردّ فريق الدعم على طلبك", "Support replied to your request", "Le support a répondu à votre demande"),
  security: L("تنبيه أمني على حسابك", "Security alert on your account", "Alerte de sécurité sur votre compte"),
  test: L("إشعار تجريبي: الإشعارات تعمل على هذا الجهاز", "Test notification: push works on this device", "Notification de test : les notifications fonctionnent sur cet appareil"),
  other: L("لديك إشعار جديد", "You have a new notification", "Vous avez une nouvelle notification"),
};

/** نص الإشعار بلغة المستخدم — لا يتضمن أي محتوى خاص (مثل نص الرسالة) */
export function buildPushContent(type: string, locale: string | null | undefined, actorName?: string | null) {
  const loc: Loc = locale === "en" || locale === "fr" ? locale : "ar";
  const label = (LABELS[type] ?? LABELS.other)[loc];
  return { title: "WHSTO", body: actorName ? `${actorName} ${label}` : label };
}

/** قنوات Android (يُنشئها التطبيق بنفس المعرّفات): المكالمات بأعلى أولوية، ثم الرسائل، ثم التفاعلات، ثم العام */
export function androidChannel(type: string): "calls" | "messages" | "social" | "default" {
  if (type === "call_incoming") return "calls";
  if (type === "message" || type === "story_reply" || type === "call_missed") return "messages";
  if (["follow", "follow_request", "like", "comment_like", "repost", "comment", "reply", "mention", "friend_request", "friend_accept", "gift_received", "story_reaction",
    "relationship", "live_started", "live_invite", "live_guest_invite", "live_battle", "room_invite", "game_invite", "friend_suggestion", "contact_joined"].includes(type)) return "social";
  return "default";
}

/**
 * إضافة معاينة المحتوى إلى إشعار الهاتف عندما يسمح بها المستخدم: نص رسالة عادية (لا المقفلة ولا المؤقتة
 * ولا الوسائط) أو نص التعليق/الرد. العنوان يصبح اسم المرسل كما في تطبيقات المراسلة.
 */
export function withPreview(content: { title: string; body: string }, type: string, data: Record<string, unknown>, actorName: string | null | undefined, allowed: boolean) {
  if (!allowed) return content;
  const text = typeof data.preview === "string" ? data.preview.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  if (!text) return content;
  if (type === "message" && data.textPreview === true) return { title: actorName || content.title, body: text };
  if (["comment", "reply", "mention"].includes(type) && typeof data.commentId === "string") return { title: content.title, body: `${content.body}: ${text}` };
  return content;
}

type PushInput = { id?: string; type: string; actorId?: string | null; entityType?: string | null; entityId?: string | null; data?: unknown };
/**
 * رسالة FCM لجهاز Android. tag يجمع إشعارات المحادثة الواحدة/المكالمة الواحدة في إشعار واحد يُستبدل
 * بدل تكديس نسخ مكررة، وTTL قصير للمكالمة (لا معنى لرنين يصل بعد دقائق).
 */
export function buildAndroidMessage(token: string, n: PushInput, content: { title: string; body: string }, data: Record<string, string>, callChannel?: string | null): Message {
  const call = n.type === "call_incoming";
  // المكالمة الفائتة تستبدل إشعار الرنين نفسه فيتوقف الصوت فور إلغاء المكالمة
  const tag = call || (n.type === "call_missed" && n.entityId) ? `call:${n.entityId}` : n.type === "message" && n.entityId ? `conv:${n.entityId}` : n.id ? `n:${n.id}` : undefined;
  return {
    token, notification: content, data,
    android: {
      priority: "high",
      ttl: call ? 30_000 : 2 * 86400_000,
      ...(tag ? { collapseKey: tag.slice(0, 64) } : {}),
      notification: { channelId: call && callChannel ? callChannel : androidChannel(n.type), color: "#7652D6", sound: call && callChannel ? "call_ring" : "default", defaultVibrateTimings: true, visibility: "private", ...(tag ? { tag } : {}) },
    },
  };
}

/** نفس محتوى رسالة FCM لكن بصيغة Expo Push (القناة، الأولوية، ومدة الصلاحية بالثواني) */
export function buildExpoMessage(token: string, n: PushInput, content: { title: string; body: string }, data: Record<string, string>, callChannel?: string | null): ExpoMessage {
  const call = n.type === "call_incoming";
  return { to: token, title: content.title, body: content.body, data, sound: "default", priority: "high", channelId: call && callChannel ? callChannel : androidChannel(n.type), ttl: call ? 30 : 2 * 86400 };
}

/** أخطاء تعني أن الرمز نفسه لم يعد صالحاً (التطبيق أُزيل أو الرمز تغيّر) — عندها يُحذف */
const FCM_DEAD = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);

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

export type PushReport = { tokenId: string; via: "expo" | "fcm" | "apns"; ok: boolean; error?: string };
export async function sendPush(userId: string, n: PushInput, opts: { fetchImpl?: typeof fetch; receiptDelayMs?: number } = {}): Promise<PushReport[]> {
  const report: PushReport[] = [];
  const all = await db.select().from(schema.pushTokens).where(eq(schema.pushTokens.userId, userId));
  if (!all.length) return report;
  const [u] = await db.select({ locale: schema.users.locale }).from(schema.users).where(eq(schema.users.id, userId));
  const [ps] = await db.select({ on: schema.userSettings.pushPreviews }).from(schema.userSettings).where(eq(schema.userSettings.userId, userId));
  const [actor] = n.actorId ? await db.select({ name: schema.users.displayName, username: schema.users.username }).from(schema.users).where(eq(schema.users.id, n.actorId)) : [];
  const d = (n.data ?? {}) as Record<string, unknown>;
  const content = withPreview(buildPushContent(n.type === "mention" && d.inComment ? "mention_comment" : n.type, u?.locale, actor?.name), n.type, d, actor?.name, ps?.on ?? false);
  // actorUsername يفتح ملف المتابِع عند الضغط على إشعار متابعة أو صداقة
  // commentId يفتح التعليق نفسه عند الضغط على إشعار تعليق/رد/إشارة
  const data = { type: n.type, notificationId: n.id ?? "", entityType: n.entityType ?? "", entityId: n.entityId ?? "", actorUsername: actor?.username ?? "", commentId: typeof d.commentId === "string" ? d.commentId : "" };
  const dead: string[] = [];

  // ── Expo Push Token (أي منصة) ──
  const expo = all.filter((t) => isExpoToken(t.token));
  if (expo.length) {
    const r: ExpoResult[] = await sendExpo(expo.map((t) => ({ tokenId: t.id, msg: buildExpoMessage(t.token, n, content, data, t.callChannel) })), opts);
    r.forEach((x) => report.push({ ...x, via: "expo" }));
  }
  const tokens = all.filter((t) => !isExpoToken(t.token));

  // ── Android (رمز FCM أصلي عبر Firebase Admin SDK) ──
  const android = tokens.filter((t) => t.platform === "android");
  const fcm = android.length ? messaging() : null;
  if (android.length && !fcm) android.forEach((t) => report.push({ tokenId: t.id, via: "fcm", ok: false, error: "fcm_not_configured" }));
  if (fcm) {
    const res = await fcm.sendEach(android.map((t) => buildAndroidMessage(t.token, n, content, data, t.callChannel)));
    res.responses.forEach((r, i) => {
      report.push({ tokenId: android[i].id, via: "fcm", ok: r.success, ...(r.success ? {} : { error: r.error?.code ?? "unknown" }) });
      if (r.success) return;
      const code = r.error?.code ?? "unknown";
      if (FCM_DEAD.has(code)) dead.push(android[i].id);
      else console.error(`[fcm] send failed (${n.type}): ${code}`);
    });
  }

  // ── iOS (APNs) ──
  const ios = tokens.filter((t) => t.platform === "ios");
  if (ios.length && config.APNS_KEY_ID && config.APNS_TEAM_ID && config.APNS_PRIVATE_KEY && config.APPLE_BUNDLE_ID) {
    const jwt = await apnsAuthToken(config.APNS_PRIVATE_KEY, config.APNS_KEY_ID, config.APNS_TEAM_ID);
    const host = config.APNS_PRODUCTION === "true" ? "https://api.push.apple.com" : "https://api.sandbox.push.apple.com";
    for (const t of ios) {
      const r = await apnsSend(host, t.token, jwt, config.APPLE_BUNDLE_ID, { aps: { alert: content, sound: "default" }, ...data });
      report.push({ tokenId: t.id, via: "apns", ok: r.status === 200, ...(r.status === 200 ? {} : { error: r.reason ?? String(r.status) }) });
      if (r.status === 410 || (r.status === 400 && r.reason === "BadDeviceToken")) dead.push(t.id);
    }
  }
  if (dead.length) await db.delete(schema.pushTokens).where(inArray(schema.pushTokens.id, dead));
  return report;
}
