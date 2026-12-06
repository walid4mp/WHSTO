import { io, type Socket } from "socket.io-client";
import { API_URL } from "./config";
import { tokens } from "./api";

let socket: Socket | null = null;
/** اتصال Socket.IO واحد للتطبيق */
export function getSocket(): Socket | null {
  if (!tokens.access) return null;
  if (socket) return socket;
  socket = io(API_URL, { path: "/realtime", auth: (cb) => cb({ token: tokens.access }), transports: ["websocket"] });
  return socket;
}
export function closeSocket() { socket?.disconnect(); socket = null; }
