import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { config } from "../config.js";
import { hmac, safeEqual } from "./crypto.js";

export const storageRoot = path.resolve(config.STORAGE_DIR);
fs.mkdirSync(storageRoot, { recursive: true });

export const abs = (key: string) => {
  const p = path.resolve(storageRoot, key);
  if (!p.startsWith(storageRoot + path.sep)) throw new Error("path_traversal");
  return p;
};
export async function ensureDir(key: string) { await fsp.mkdir(path.dirname(abs(key)), { recursive: true }); }

/** روابط موقّعة للوسائط الخاصة */
export function signedMediaUrl(mediaId: string, variant: string, ttlSec = 3600) {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = hmac(`${mediaId}:${variant}:${exp}`).slice(0, 32);
  return `${config.PUBLIC_API_URL}/v1/media/${mediaId}/${variant}?exp=${exp}&sig=${sig}`;
}
export function verifyMediaSig(mediaId: string, variant: string, exp?: string, sig?: string) {
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  return safeEqual(hmac(`${mediaId}:${variant}:${exp}`).slice(0, 32), sig);
}
export const publicMediaUrl = (mediaId: string, variant: string) => `${config.PUBLIC_API_URL}/v1/media/${mediaId}/${variant}`;

export function run(cmd: string, args: string[], timeoutMs = 10 * 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    const t = setTimeout(() => { p.kill("SIGKILL"); reject(new Error("timeout")); }, timeoutMs);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => { clearTimeout(t); code === 0 ? resolve(out) : reject(new Error(err.slice(-500))); });
  });
}

export async function ffprobe(file: string) {
  const out = await run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], 60_000);
  return JSON.parse(out) as { format: { duration?: string; format_name: string }; streams: Array<{ codec_type: string; width?: number; height?: number }> };
}
