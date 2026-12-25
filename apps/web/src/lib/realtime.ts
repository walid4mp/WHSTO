import { io, type Socket } from "socket.io-client";
import { ensureAccess, tokens } from "./api";

let socket: Socket | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let failures = 0;

/**
 * الحضور الظاهر (النقطة الخضراء): التبويب المرئي يعني «متصل». إخفاء التبويب لا يُبلَّغ إلا بعد دقيقة
 * حتى لا يختفي المستخدم بمجرد التنقل بين التبويبات؛ العودة تُبلَّغ فوراً.
 */
const HIDDEN_AFTER_MS = 60_000;
const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";
let hideTimer: ReturnType<typeof setTimeout> | null = null;
let watching = false;
function watchVisibility() {
  if (watching || typeof document === "undefined") return;
  watching = true;
  document.addEventListener("visibilitychange", () => {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    if (visible()) socket?.emit("app:state", { active: true });
    else hideTimer = setTimeout(() => { hideTimer = null; if (!visible()) socket?.emit("app:state", { active: false }); }, HIDDEN_AFTER_MS);
  });
}

/** اتصال Socket.IO واحد للتطبيق؛ كل محاولة اتصال تأخذ رمز وصول صالحاً */
export function getSocket(): Socket | null {
  if (!tokens.access) return null;
  if (socket) return socket;
  const s = io((import.meta.env.VITE_API_URL as string | undefined) ?? "/", {
    path: "/realtime",
    transports: ["websocket", "polling"],
    // بعد غياب طويل يكون الرمز منتهياً: نجدده قبل المصافحة بدل أن يرفضها الخادم
    auth: (cb) => { ensureAccess().catch(() => "transient").finally(() => cb({ token: tokens.access ?? "", active: visible() })); },
  });
  s.on("connect", () => { failures = 0; });
  watchVisibility();
  s.on("connect_error", (err) => {
    // إن رفض الخادم المصافحة يتوقف الاتصال التلقائي (active = false): نجدد الرمز ونعيد المحاولة بتباعد متزايد
    if (s.active || socket !== s || retryTimer) return;
    const wait = Math.min(60_000, 2000 * 2 ** failures++);
    retryTimer = setTimeout(async () => {
      retryTimer = null;
      if (socket !== s || s.connected) return;
      const r = await ensureAccess(err.message === "unauthorized");
      if (r !== "invalid" && socket === s && !s.connected) s.connect();
    }, wait);
  });
  socket = s;
  return s;
}
export function closeSocket() {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  failures = 0;
  socket?.disconnect(); socket = null;
}
