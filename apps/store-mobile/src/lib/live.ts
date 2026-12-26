import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { io, type Socket } from "socket.io-client";
import { renew, session } from "./api";
import { API_URL } from "./config";

type Hit = { storeId: string; chatId: string };
const subs = new Set<(h: Hit) => void>();
let socket: Socket | null = null, timer: ReturnType<typeof setTimeout> | undefined;
const expired = (t: string) => { try { return (JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { exp: number }).exp * 1000 < Date.now() + 15_000; } catch { return true; } };
/** اتصال لحظي ما دامت شاشة رسائل مفتوحة. active: false، فتصفح المتجر لا يُظهر المستخدم متصلاً في WHSTO SOCIAL */
function start() {
  if (socket || !session.access) return;
  const s = socket = io(API_URL, { path: "/realtime", transports: ["websocket", "polling"], auth: (cb) => { (session.access && expired(session.access) ? renew() : Promise.resolve(null)).catch(() => null).finally(() => cb({ token: session.access ?? "", active: false })); } });
  s.on("store:chat", (h: Hit) => subs.forEach((f) => f(h)));
  s.on("connect_error", (e) => { if (s.active || socket !== s) return; clearTimeout(timer); timer = setTimeout(() => { void (async () => { if (e.message === "unauthorized") await renew().catch(() => null); if (socket === s && session.access) s.connect(); })(); }, 5000); });
}
const stop = () => { clearTimeout(timer); socket?.disconnect(); socket = null; };
/** يعيد القراءة عند وصول رسالة، وعند العودة إلى التطبيق، وكل 12 ثانية إن انقطع الاتصال اللحظي */
export function useFresh(run: () => unknown, match: (h: Hit) => boolean = () => true) {
  const f = useRef(run), m = useRef(match);
  useEffect(() => { f.current = run; m.current = match; });
  useEffect(() => {
    const go = () => { if (AppState.currentState !== "background") f.current(); }, hit = (h: Hit) => { if (m.current(h)) go(); };
    subs.add(hit); start();
    const poll = setInterval(() => { if (!socket?.connected) go(); }, 12_000), app = AppState.addEventListener("change", (s) => { if (s === "active") go(); });
    return () => { subs.delete(hit); clearInterval(poll); app.remove(); setTimeout(() => { if (!subs.size) stop(); }, 3000); };
  }, []);
}
