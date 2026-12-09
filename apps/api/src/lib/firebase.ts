import fs from "node:fs";
import path from "node:path";
import { initializeApp, cert, getApps, type App } from "firebase-admin/app";
import { getMessaging, type Messaging } from "firebase-admin/messaging";
import { config } from "../config.js";

/**
 * حساب خدمة Firebase للخادم (Firebase Admin SDK) — يُقرأ دون نسخه إلى المستودع:
 *  1) FIREBASE_SERVICE_ACCOUNT: نص JSON أو Base64 له.
 *  2) FIREBASE_SERVICE_ACCOUNT_FILE أو GOOGLE_APPLICATION_CREDENTIALS: مسار ملف.
 *  3) Secret Files في Render: أي ملف ‎*.json في ‎/etc/secrets أو جذر المشروع نوعه service_account.
 * لا يُسجَّل أي جزء من المفتاح الخاص؛ الحالة تعرض اسم المشروع ومصدر الملف فقط.
 */
type ServiceAccount = { type: string; project_id: string; client_email: string; private_key: string };
export type FirebaseSource = { projectId: string; source: string };

function valid(j: unknown): j is ServiceAccount {
  const s = j as Partial<ServiceAccount> | null;
  return !!s && s.type === "service_account" && typeof s.project_id === "string" && typeof s.client_email === "string"
    && typeof s.private_key === "string" && s.private_key.includes("PRIVATE KEY");
}

function parseMaybeBase64(raw: string): unknown {
  const t = raw.trim();
  try { return JSON.parse(t.startsWith("{") ? t : Buffer.from(t, "base64").toString("utf8")); } catch { return null; }
}

function readJson(file: string): unknown {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 64 * 1024) return null;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch { return null; }
}

/** جذر المستودع (يحتوي pnpm-workspace.yaml) حيث يضع Render الملفات السرية أيضاً */
function repoRoot(): string | null {
  let dir = process.cwd();
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(dir, "pnpm-workspace.yaml"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

export function findServiceAccount(): { sa: ServiceAccount; source: string } | null {
  if (config.FIREBASE_SERVICE_ACCOUNT) {
    const j = parseMaybeBase64(config.FIREBASE_SERVICE_ACCOUNT);
    if (valid(j)) return { sa: j, source: "env:FIREBASE_SERVICE_ACCOUNT" };
    console.error("[fcm] FIREBASE_SERVICE_ACCOUNT is set but is not a valid service account JSON");
  }
  for (const f of [config.FIREBASE_SERVICE_ACCOUNT_FILE, process.env.GOOGLE_APPLICATION_CREDENTIALS]) {
    if (!f) continue;
    const j = readJson(f);
    if (valid(j)) return { sa: j, source: `file:${path.basename(f)}` };
    console.error(`[fcm] ${path.basename(f)} is not a readable service account JSON`);
  }
  const dirs = ["/etc/secrets", repoRoot(), process.cwd()].filter((d): d is string => !!d);
  for (const dir of [...new Set(dirs)]) {
    let names: string[] = [];
    try { names = fs.readdirSync(dir).filter((n) => n.toLowerCase().endsWith(".json")); } catch { continue; }
    // ملفات تذكر firebase أولاً
    names.sort((a, b) => Number(/firebase|service|admin|fcm/i.test(b)) - Number(/firebase|service|admin|fcm/i.test(a)));
    for (const n of names) {
      const j = readJson(path.join(dir, n));
      if (valid(j)) return { sa: j, source: `${dir === "/etc/secrets" ? "secret-file" : "file"}:${n}` };
    }
  }
  return null;
}

let app: App | null | undefined;
let info: FirebaseSource | null = null;
/** تطبيق Firebase Admin (مرة واحدة)، أو null إن لم يوجد حساب خدمة */
export function firebaseApp(): App | null {
  if (app !== undefined) return app;
  const found = findServiceAccount();
  if (!found) { app = null; return null; }
  const { sa, source } = found;
  const name = "whsto-fcm";
  app = getApps().find((a) => a.name === name) ?? initializeApp({
    credential: cert({ projectId: sa.project_id, clientEmail: sa.client_email, privateKey: sa.private_key.replace(/\\n/g, "\n") }),
    projectId: sa.project_id,
  }, name);
  info = { projectId: sa.project_id, source };
  console.log(`[fcm] Firebase Admin ready for project ${sa.project_id} (${source})`);
  return app;
}
export const firebaseInfo = () => { firebaseApp(); return info; };
export function messaging(): Messaging | null { const a = firebaseApp(); return a ? getMessaging(a) : null; }

/** فحص فعلي دون إرسال لأحد: رسالة dry-run إلى موضوع تحقق من المفتاح وصلاحية FCM API في المشروع */
let health: { at: number; body: Record<string, unknown> } | null = null;
export async function fcmHealth(maxAgeMs = 10 * 60_000) {
  if (health && Date.now() - health.at < maxAgeMs) return health.body;
  const m = messaging();
  let body: Record<string, unknown>;
  if (!m) body = { configured: false, ok: false, error: "no_service_account" };
  else {
    try {
      await m.send({ topic: "whsto-health-check", notification: { title: "WHSTO", body: "health" } }, true);
      body = { configured: true, ok: true, projectId: info?.projectId, source: info?.source };
    } catch (e) {
      const err = e as { code?: string; message?: string };
      body = { configured: true, ok: false, projectId: info?.projectId, source: info?.source, error: `${err.code ?? "error"}: ${(err.message ?? "").slice(0, 200)}` };
    }
  }
  health = { at: Date.now(), body };
  return body;
}
