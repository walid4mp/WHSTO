import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { authenticateToken } from "./auth.js";
import { config } from "../config.js";

let io: Server | null = null;
type Handler = (socket: import("socket.io").Socket, userId: string) => void;
const connectionHandlers: Handler[] = [];
export const onSocket = (h: Handler) => connectionHandlers.push(h);
const online = new Map<string, number>();
/**
 * الحضور الظاهر للآخرين (النقطة الخضراء): جهاز واحد على الأقل متصل **وفي المقدمة**.
 * التحول إلى «غير متصل» يُعلن بعد مهلة قصيرة (PRESENCE_GRACE_MS) فلا يومض عند تبديل التطبيقات أو انقطاع لحظي،
 * والعودة خلال المهلة لا تُعلن شيئاً. انقطاع الشبكة يُكتشف بنبضات Socket.IO (ping/pong).
 */
const activeSockets = new Map<string, number>();
const shown = new Set<string>();
const absentTimers = new Map<string, ReturnType<typeof setTimeout>>();
type PresenceHook = (userId: string, online: boolean) => void;
const presenceHooks: PresenceHook[] = [];
/** يُستدعى عند تحول المستخدم من غير متصل إلى متصل أو العكس (أول جهاز / آخر جهاز) */
export const onPresence = (h: PresenceHook) => presenceHooks.push(h);
const firePresence = (uid: string, on: boolean) => { for (const h of presenceHooks) { try { h(uid, on); } catch { /* لا يوقف الاتصال */ } } };
/** آخر ظهور يُكتب عند الاتصال والانقطاع (وليس مع كل حدث) */
async function touchLastSeen(uid: string) {
  try {
    const { db, schema } = await import("../db/index.js");
    const { eq } = await import("drizzle-orm");
    await db.update(schema.users).set({ lastSeenAt: new Date() }).where(eq(schema.users.id, uid));
  } catch { /* غير حرج */ }
}

function becomePresent(uid: string) {
  const t = absentTimers.get(uid);
  if (t) { clearTimeout(t); absentTimers.delete(uid); }
  if (!shown.has(uid)) { shown.add(uid); void touchLastSeen(uid); firePresence(uid, true); }
}
function scheduleAbsent(uid: string) {
  if (absentTimers.has(uid) || !shown.has(uid)) return;
  const tm = setTimeout(() => {
    absentTimers.delete(uid);
    if (activeSockets.has(uid) || !shown.has(uid)) return;
    shown.delete(uid); void touchLastSeen(uid); firePresence(uid, false);
  }, config.PRESENCE_GRACE_MS);
  tm.unref?.();
  absentTimers.set(uid, tm);
}
/** يُحسب كل اتصال مرة واحدة فقط في عداد المقدمة */
function setActive(socket: import("socket.io").Socket, uid: string, active: boolean) {
  if ((socket.data.counted === true) === active) return;
  socket.data.counted = active;
  const n = (activeSockets.get(uid) ?? 0) + (active ? 1 : -1);
  if (n > 0) { activeSockets.set(uid, n); if (active) becomePresent(uid); }
  else { activeSockets.delete(uid); scheduleAbsent(uid); }
}

export function initRealtime(server: HttpServer) {
  // نبضات أقصر من الافتراضي: الاتصال الميت يُكتشف خلال ~35 ثانية بدل ~45
  io = new Server(server, { cors: { origin: config.WEB_ORIGINS.split(","), credentials: true }, path: "/realtime", pingInterval: 20_000, pingTimeout: 15_000 });
  io.use(async (socket, next) => {
    try {
      const token = (socket.handshake.auth?.token as string) ?? "";
      const u = await authenticateToken(token);
      socket.data.userId = u.id;
      socket.data.user = u;
      next();
    } catch { next(new Error("unauthorized")); }
  });
  io.on("connection", (socket) => {
    const uid = socket.data.userId as string;
    socket.join(`user:${uid}`);
    online.set(uid, (online.get(uid) ?? 0) + 1);
    // حالة التطبيق في هذا الجهاز: في المقدمة أو الخلفية، والمحادثة المفتوحة الآن (لتقرير إرسال إشعار الهاتف)
    socket.data.active = socket.handshake.auth?.active !== false;
    socket.data.focus = null as string | null;
    socket.on("app:state", (p: { active?: boolean }) => { socket.data.active = p?.active !== false; if (!socket.data.active) socket.data.focus = null; setActive(socket, uid, socket.data.active); });
    socket.on("conv:focus", (p: { conversationId?: string | null }) => {
      const c = p?.conversationId;
      socket.data.focus = typeof c === "string" && /^[0-9a-f-]{36}$/i.test(c) ? c : null;
    });
    setActive(socket, uid, socket.data.active);
    socket.on("disconnect", () => {
      const n = (online.get(uid) ?? 1) - 1;
      if (n <= 0) online.delete(uid); else online.set(uid, n);
      setActive(socket, uid, false);
    });
    for (const h of connectionHandlers) h(socket, uid);
  });
  return io;
}
export const getIo = () => io;
/** متصل بأي جهاز (حتى في الخلفية): لقرارات الإشعارات والتسليم، لا للعرض */
export const isOnline = (uid: string) => online.has(uid);
/** الحضور الظاهر للآخرين (في المقدمة، مع مهلة الخروج) */
export const isPresent = (uid: string) => shown.has(uid);
export const onlineCount = () => online.size;
async function userSockets(uid: string) { return io ? io.in(`user:${uid}`).fetchSockets() : []; }
/** هل التطبيق مفتوح في المقدمة على أحد أجهزة المستخدم؟ */
export async function isForeground(uid: string) {
  if (!online.has(uid)) return false;
  return (await userSockets(uid)).some((s) => s.data.active !== false);
}
/** هل المستخدم يشاهد هذه المحادثة الآن على جهاز في المقدمة؟ */
export async function isViewing(uid: string, conversationId: string) {
  if (!online.has(uid)) return false;
  return (await userSockets(uid)).some((s) => s.data.active !== false && s.data.focus === conversationId);
}
export function emitToUser(userId: string, event: string, data: unknown) { io?.to(`user:${userId}`).emit(event, data); }
export function emitToRoom(room: string, event: string, data: unknown) { io?.to(room).emit(event, data); }
