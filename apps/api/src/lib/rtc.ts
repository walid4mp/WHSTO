import { AccessToken, TrackSource, RoomServiceClient } from "livekit-server-sdk";
import { config } from "../config.js";
import { unavailable } from "./errors.js";

/** الاتصالات اللحظية عبر LiveKit (SFU مفتوح المصدر). لا محاكاة: بدون إعداد تُرفض الطلبات بوضوح. */
export const rtcConfigured = () => !!(config.LIVEKIT_URL && config.LIVEKIT_API_KEY && config.LIVEKIT_API_SECRET);

export async function rtcToken(o: { identity: string; name: string; room: string; canPublish?: boolean; canScreenShare?: boolean; canPublishData?: boolean; ttlSec?: number; metadata?: string; sources?: TrackSource[] }) {
  if (!rtcConfigured()) throw unavailable("rtc_not_configured", "LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET are required");
  const at = new AccessToken(config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET, { identity: o.identity, name: o.name, ttl: o.ttlSec ?? 3600, metadata: o.metadata });
  // sources يحدد بدقة ما يُسمح بنشره (مثلاً الميكروفون فقط في الغرف الصوتية)
  const sources = o.canPublish === false ? [] : o.sources ?? [TrackSource.CAMERA, TrackSource.MICROPHONE, ...(o.canScreenShare !== false ? [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO] : [])];
  at.addGrant({ room: o.room, roomJoin: true, canPublish: o.canPublish !== false, canSubscribe: true, canPublishData: o.canPublishData !== false, canPublishSources: sources });
  return { url: config.LIVEKIT_URL!, token: await at.toJwt() };
}

export function roomService() {
  if (!rtcConfigured()) return null;
  return new RoomServiceClient(config.LIVEKIT_URL!.replace(/^ws/, "http"), config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET);
}
/** إخراج مشارك (للمشرفين) */
export async function rtcRemoveParticipant(room: string, identity: string) {
  await roomService()?.removeParticipant(room, identity).catch(() => {});
}
export async function rtcDeleteRoom(room: string) {
  await roomService()?.deleteRoom(room).catch(() => {});
}
/** استدعاء لواجهة LiveKit لا يُفشل الطلب: قاعدة البيانات هي المرجع، وما يفوت هنا يُطبَّق عند الانضمام التالي عبر صلاحيات الرمز */
export async function rtcTry<T>(fn: (svc: RoomServiceClient) => Promise<T>, timeoutMs = 6000): Promise<T | null> {
  const svc = roomService();
  if (!svc) return null;
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([fn(svc), new Promise<null>((res) => { timer = setTimeout(() => res(null), timeoutMs); })]);
  } catch { return null; } finally { clearTimeout(timer); }
}

/**
 * فحص حقيقي لإعداد LiveKit: يُصدر Token ويستدعي واجهة LiveKit (listRooms) بالمفتاحين.
 * نجاح الاستدعاء يثبت أن العنوان صحيح والمفتاح والسر مقبولان، دون كشف أي قيمة سرية.
 */
export async function rtcHealth(): Promise<{ configured: boolean; ok: boolean; host?: string; latencyMs?: number; error?: string }> {
  if (!rtcConfigured()) return { configured: false, ok: false, error: "not_configured" };
  let host: string | undefined;
  try { host = new URL(config.LIVEKIT_URL!.replace(/^ws/, "http")).host; } catch { return { configured: true, ok: false, error: "invalid_url" }; }
  const t0 = Date.now();
  try {
    await rtcToken({ identity: "health-check", name: "health", room: "health-check", ttlSec: 60 });
    await Promise.race([roomService()!.listRooms(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 8000))]);
    return { configured: true, ok: true, host, latencyMs: Date.now() - t0 };
  } catch (e) {
    const msg = (e as Error).message ?? "";
    return { configured: true, ok: false, host, error: /401|unauthorized|invalid/i.test(msg) ? "unauthorized" : /timeout/i.test(msg) ? "timeout" : "unreachable" };
  }
}
