import { io, type Socket } from "socket.io-client";
import { tokens } from "./api";

let socket: Socket | null = null;
/** اتصال Socket.IO واحد للتطبيق؛ يُعاد إنشاؤه عند تغير الرمز */
export function getSocket(): Socket | null {
  if (!tokens.access) return null;
  if (socket) return socket;
  socket = io((import.meta.env.VITE_API_URL as string | undefined) ?? "/", { path: "/realtime", auth: (cb) => cb({ token: tokens.access }), transports: ["websocket", "polling"] });
  return socket;
}
export function closeSocket() { socket?.disconnect(); socket = null; }
