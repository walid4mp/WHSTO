import { AppState, Platform } from "react-native";
import { io, type Socket } from "socket.io-client";
import { API_URL } from "./config";
import { ensureAccess, tokens } from "./api";

let socket: Socket | null = null;
/** شاشات تحتاج الاتصال حتى في الخلفية (مكالمة، غرفة صوتية، بث) */
let holds = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let failures = 0;

const native = Platform.OS !== "web";
const foreground = () => (native ? AppState.currentState === "active" : typeof document === "undefined" || document.visibilityState !== "hidden");

/** اتصال Socket.IO واحد للتطبيق؛ كل محاولة اتصال تأخذ رمز وصول صالحاً */
export function getSocket(): Socket | null {
  if (!tokens.access) return null;
  if (socket) return socket;
  const s = io(API_URL, {
    path: "/realtime",
    transports: ["websocket"],
    // بعد غياب طويل يكون الرمز منتهياً: نجدده قبل المصافحة بدل أن يرفضها الخادم
    // active: هل التطبيق في المقدمة؟ الخادم يرسل إشعار الهاتف لمن ليس في المقدمة حتى لو بقي متصلاً
    auth: (cb) => { ensureAccess().catch(() => "transient").finally(() => cb({ token: tokens.access ?? "", active: foreground() })); },
  });
  s.on("connect", () => {
    failures = 0;
    // عودة الاتصال: إرسال ما بقي في صندوق الصادر، وإعادة إعلام الخادم بالمحادثة المفتوحة
    void import("./outbox").then((m) => m.flushOutbox()).catch(() => {});
    if (focused) s.emit("conv:focus", { conversationId: focused });
  });
  // وصول الرسالة إلى الجهاز = "تم التسليم" للمرسل (حتى قبل فتح المحادثة)
  s.on("message:new", (m: { conversationId?: string; mine?: boolean }) => { if (m?.conversationId) s.emit("message:delivered", { conversationId: m.conversationId }); });
  s.on("connect_error", (err) => {
    // إن رفض الخادم المصافحة يتوقف الاتصال التلقائي (active = false): نجدد الرمز ونعيد المحاولة بتباعد متزايد
    if (s.active || socket !== s || retryTimer) return;
    const wait = Math.min(60_000, 2000 * 2 ** failures++);
    retryTimer = setTimeout(async () => {
      retryTimer = null;
      if (socket !== s || s.connected || (native && AppState.currentState !== "active")) return;
      const r = await ensureAccess(err.message === "unauthorized");
      if (r !== "invalid" && socket === s && !s.connected) s.connect();
    }, wait);
  });
  socket = s;
  return s;
}

let focused: string | null = null;
/** المحادثة المفتوحة الآن (لا يُرسل إشعار هاتف لرسائلها) */
export function focusConversation(id: string | null) {
  focused = id;
  socket?.emit("conv:focus", { conversationId: id });
}

export function closeSocket() {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  failures = 0;
  socket?.disconnect(); socket = null;
}

/**
 * يبقي الاتصال قائماً حين ينتقل التطبيق إلى الخلفية (أثناء مكالمة أو غرفة صوتية أو بث).
 * تُعيد دالة التحرير.
 */
export function holdSocket() {
  holds++;
  let released = false;
  return () => { if (!released) { released = true; holds--; } };
}

if (native) {
  AppState.addEventListener("change", (st) => {
    if (!socket) return;
    if (socket.connected) socket.emit("app:state", { active: st === "active" });
    if (st === "active") void import("./outbox").then((m) => m.flushOutbox()).catch(() => {});
    if (st === "active") {
      // العودة إلى التطبيق: إعادة الاتصال فوراً (والمصافحة تجدد الرمز إن انتهى)
      if (!socket.connected) { failures = 0; socket.connect(); }
    } else if (st === "background" && holds === 0) {
      // في الخلفية يُغلق الاتصال فيعدّ الخادمُ المستخدمَ غير متصل وتصله إشعارات الرسائل عبر FCM
      socket.disconnect();
    }
  });
}

/**
 * نسخة الويب من التطبيق: التبويب المخفي لا يُبلَّغ «غير نشط» إلا بعد دقيقة (مثل الموقع) حتى لا تختفي النقطة الخضراء
 * بمجرد التنقل بين التبويبات؛ العودة تُبلَّغ فوراً.
 */
if (!native && typeof document !== "undefined") {
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  document.addEventListener("visibilitychange", () => {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    if (document.visibilityState !== "hidden") socket?.emit("app:state", { active: true });
    else hideTimer = setTimeout(() => { hideTimer = null; if (document.visibilityState === "hidden") socket?.emit("app:state", { active: false }); }, 60_000);
  });
}
