import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { authenticateToken } from "./auth.js";
import { config } from "../config.js";

let io: Server | null = null;
type Handler = (socket: import("socket.io").Socket, userId: string) => void;
const connectionHandlers: Handler[] = [];
export const onSocket = (h: Handler) => connectionHandlers.push(h);
const online = new Map<string, number>();

export function initRealtime(server: HttpServer) {
  io = new Server(server, { cors: { origin: config.WEB_ORIGINS.split(","), credentials: true }, path: "/realtime" });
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
    socket.on("disconnect", () => {
      const n = (online.get(uid) ?? 1) - 1;
      if (n <= 0) online.delete(uid); else online.set(uid, n);
    });
    for (const h of connectionHandlers) h(socket, uid);
  });
  return io;
}
export const getIo = () => io;
export const isOnline = (uid: string) => online.has(uid);
export const onlineCount = () => online.size;
export function emitToUser(userId: string, event: string, data: unknown) { io?.to(`user:${userId}`).emit(event, data); }
export function emitToRoom(room: string, event: string, data: unknown) { io?.to(room).emit(event, data); }
