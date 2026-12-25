import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { devOutbox } from "../src/lib/mailer.js";

let app: FastifyInstance | null = null;
export async function getApp() {
  if (!app) { app = await buildApp({ logger: false }); await app.ready(); }
  return app;
}
let n = 0;
export const uniq = () => `${Date.now().toString(36)}${(n++).toString(36)}${Math.floor(Math.random() * 1e4)}`;

export async function api(method: string, url: string, opts: { token?: string; body?: unknown; headers?: Record<string, string>; query?: Record<string, string> } = {}) {
  const a = await getApp();
  const qs = opts.query ? `${url.includes("?") ? "&" : "?"}${new URLSearchParams(opts.query).toString()}` : "";
  const res = await a.inject({
    method: method as "GET", url: `/v1${url}${qs}`,
    headers: { ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.body !== undefined ? { "content-type": "application/json" } : {}), ...(opts.headers ?? {}) },
    payload: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  let json: any = null;
  try { json = res.json(); } catch { /* */ }
  return { status: res.statusCode, body: json };
}

export function lastCode(email: string) {
  const m = devOutbox.get(email.toLowerCase());
  const code = m?.text.match(/\b(\d{6})\b/)?.[1];
  if (!code) throw new Error("no code for " + email);
  return code;
}

/** ينشئ مستخدماً مؤكد البريد ويعيد الرموز */
export async function makeUser(overrides: Partial<{ email: string; username: string; birthDate: string }> = {}) {
  const id = uniq();
  const email = overrides.email ?? `u${id}@whsto.test`;
  const username = overrides.username ?? `u${id}`.slice(0, 30);
  const r = await api("POST", "/auth/register", { body: {
    email, password: "Passw0rd!x", username, displayName: `User ${id}`, birthDate: overrides.birthDate ?? "1995-05-05", acceptTerms: true,
  } });
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  const v = await api("POST", "/auth/verify-contact", { token: r.body.accessToken, body: { code: lastCode(email) } });
  if (v.status !== 200) throw new Error(JSON.stringify(v.body));
  return { id: r.body.user.id as string, email, username, token: r.body.accessToken as string, refreshToken: r.body.refreshToken as string };
}

import sharp from "sharp";
import fs from "node:fs";
export async function pngBuffer(w = 64, h = 64) {
  return sharp({ create: { width: w, height: h, channels: 3, background: { r: 118, g: 82, b: 214 } } }).png().toBuffer();
}
export const fixture = (name: string) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

export async function upload(token: string, buf: Buffer, filename: string, query = "") {
  const a = await getApp();
  const boundary = "----whsto" + Math.random().toString(16).slice(2);
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    buf, Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await a.inject({ method: "POST", url: `/v1/media${query}`, headers: { authorization: `Bearer ${token}`, "content-type": `multipart/form-data; boundary=${boundary}` }, payload });
  return { status: res.statusCode, body: res.json() };
}
export async function readyMedia(token: string, buf: Buffer, filename: string, query = "") {
  const { drainMedia } = await import("../src/lib/media-processing.js");
  const r = await upload(token, buf, filename, query);
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  await drainMedia();
  const g = await api("GET", `/media/${r.body.media.id}`, { token });
  return g.body.media;
}
