import crypto from "node:crypto";
import { config } from "../config.js";

const key = Buffer.from(config.DATA_ENCRYPTION_KEY, "hex");

export const sha256 = (v: string) => crypto.createHash("sha256").update(v).digest("hex");
export const hmac = (v: string, secret = config.JWT_SECRET) => crypto.createHmac("sha256", secret).update(v).digest("hex");
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");
export const randomCode = (digits = 6) => crypto.randomInt(0, 10 ** digits).toString().padStart(digits, "0");
export const safeEqual = (a: string, b: string) => {
  const ab = Buffer.from(a), bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
};

/** تشفير AES-256-GCM للبيانات الحساسة المخزنة (مثل أسرار TOTP) */
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64url")).join(".");
}
export function decrypt(payload: string): string {
  const [iv, tag, enc] = payload.split(".").map((p) => Buffer.from(p, "base64url"));
  const d = crypto.createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}
