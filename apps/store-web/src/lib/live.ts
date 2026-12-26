import type { Socket } from "socket.io-client";
import { renew, session } from "./api";

type Hit = { storeId: string; chatId: string };
const subs = new Set<(h: Hit) => void>();
let socket: Socket | null = null, starting = false, timer: ReturnType<typeof setTimeout> | undefined;
const expired = (t: string) => { try { return JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).exp * 1000 < Date.now() + 15_000; } catch { return true; } };

/** اتصال لحظي ما دامت صفحة رسائل مفتوحة. وإن تعذر فالصفحة تسأل الخادم كل بضع ثوانٍ */
async function start() {
  if (socket || starting) return;
  starting = true;
  try {
    const { io } = await import("socket.io-client");
    if (!subs.size || !session.access) return;
    const s = socket = io((import.meta.env.VITE_API_URL as string | undefined) ?? "/", {
      path: "/realtime", transports: ["websocket", "polling"],
      // active: false، فتصفح المتجر لا يُظهر المستخدم متصلاً في WHSTO SOCIAL
      auth: (cb) => { (session.access && expired(session.access) ? renew() : Promise.resolve()).catch(() => {}).finally(() => cb({ token: session.access ?? "", active: false })); },
    });
    s.on("store:chat", (h: Hit) => subs.forEach((f) => f(h)));
    s.on("connect_error", (e) => { if (s.active || socket !== s) return; clearTimeout(timer); timer = setTimeout(async () => { if (e.message === "unauthorized") await renew().catch(() => {}); if (socket === s && session.access) s.connect(); }, 5000); });
  } catch { /* يبقى السؤال الدوري */ } finally { starting = false; }
}
const stop = () => { clearTimeout(timer); socket?.disconnect(); socket = null; };
export const isLive = () => !!socket?.connected;
export function onChat(f: (h: Hit) => void) {
  subs.add(f); void start();
  return () => { subs.delete(f); setTimeout(() => { if (!subs.size) stop(); }, 3000); };
}
window.addEventListener("store:signed-out", stop);
