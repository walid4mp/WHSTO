import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { config } from "../config.js";
import { pool } from "../db/index.js";
import { directUrl, poolOptions } from "../db/url.js";
import { STORE_ROLE } from "./context.js";
import { sha256 } from "../lib/crypto.js";

/**
 * هجرات المتجر: منفصلة عن هجرات SOCIAL، ولا تعمل عند إقلاع الخادم أبداً.
 *   pnpm --filter @whsto/api store:migrate up | status | down [--with-data]
 */
const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../drizzle-store");
const LOCK = 774_212;

const files = async () => Promise.all((await fs.readdir(DIR)).filter((f) => f.endsWith(".up.sql")).sort().map(async (f) => {
  const id = f.slice(0, -".up.sql".length), up = await fs.readFile(path.join(DIR, f), "utf8");
  return { id, up, down: await fs.readFile(path.join(DIR, `${id}.down.sql`), "utf8"), checksum: sha256(up) };
}));
async function applied(c: pg.ClientBase) {
  if (!(await c.query("SELECT to_regclass('public.__store_migrations') AS t")).rows[0].t) return [];
  return (await c.query<{ id: string; checksum: string }>("SELECT id, checksum FROM public.__store_migrations ORDER BY id")).rows;
}
/** اتصال مباشر واحد كهجرات SOCIAL، لا عبر المجمّع: PgBouncer يرفض إعدادات الاتصال مثل lock_timeout */
async function locked<T>(fn: (c: pg.ClientBase) => Promise<T>) {
  const c = new pg.Client(poolOptions(config.DATABASE_URL_DIRECT ?? directUrl(config.DATABASE_URL)));
  c.on("error", () => {});
  try {
    await c.connect();
    await c.query("BEGIN"); await c.query("SELECT pg_advisory_xact_lock($1)", [LOCK]);
    const r = await fn(c); await c.query("COMMIT"); return r;
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { await c.end().catch(() => {}); }
}

export const migrateUp = () => locked(async (c) => {
  await c.query("CREATE TABLE IF NOT EXISTS public.__store_migrations (id text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
  const done = new Map((await applied(c)).map((r) => [r.id, r.checksum])), ran: string[] = [];
  for (const m of await files()) {
    const prev = done.get(m.id);
    if (prev && prev !== m.checksum) throw new Error(`هجرة مطبَّقة تغيّر محتواها: ${m.id}`);
    if (prev) continue;
    await c.query(m.up);
    await c.query("INSERT INTO public.__store_migrations (id, checksum) VALUES ($1, $2)", [m.id, m.checksum]);
    ran.push(m.id);
  }
  await grantStoreRole(c);
  return ran;
});

/** دور بلا تسجيل دخول يخضع للعزل، يُنشأ فقط إن كان دور الاتصال يتجاوز RLS (مثل دور Neon الافتراضي) */
async function grantStoreRole(c: pg.ClientBase) {
  if (!(await c.query("SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)")).rowCount) return;
  await c.query(`DO $$ BEGIN CREATE ROLE ${STORE_ROLE} NOLOGIN NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$`);
  if (!(await c.query("SELECT 1 FROM pg_roles WHERE rolname = $1 AND NOT rolsuper AND NOT rolbypassrls", [STORE_ROLE])).rowCount) throw new Error(`الدور ${STORE_ROLE} موجود لكنه يتجاوز العزل`);
  await c.query(`GRANT ${STORE_ROLE} TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`);
  for (const s of ["public", "store"]) await c.query(`GRANT USAGE ON SCHEMA ${s} TO ${STORE_ROLE};
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${s} TO ${STORE_ROLE}; GRANT USAGE ON ALL SEQUENCES IN SCHEMA ${s} TO ${STORE_ROLE};
    ALTER DEFAULT PRIVILEGES IN SCHEMA ${s} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${STORE_ROLE}; ALTER DEFAULT PRIVILEGES IN SCHEMA ${s} GRANT USAGE ON SEQUENCES TO ${STORE_ROLE}`);
  await c.query(`REVOKE ALL ON public.__store_migrations, public.sessions, public.otp_codes FROM ${STORE_ROLE}`);
}

/** يعيد آخر هجرة. يرفض إن كان في المتجر أي متجر أو متسوق، حتى لا تُحذف بيانات بالخطأ */
export const migrateDown = (withData = false) => locked(async (c) => {
  const last = (await applied(c)).at(-1);
  if (!last) return null;
  await c.query("SELECT set_config('store.platform', 'on', true)");
  // row_security=off يجعل Postgres يرمي خطأ بدل إخفاء الصفوف؛ لذا نعدّ عبر تعطيل FORCE داخل المعاملة نفسها
  await c.query("ALTER TABLE store.stores NO FORCE ROW LEVEL SECURITY; ALTER TABLE store.customers NO FORCE ROW LEVEL SECURITY");
  const n = Number((await c.query("SELECT (SELECT count(*) FROM store.stores) + (SELECT count(*) FROM store.customers) AS n")).rows[0].n);
  if (n > 0 && !withData) throw new Error(`في المتجر ${n} سجلاً. الرجوع يحذفها؛ أعد التشغيل مع --with-data إن كنت متأكداً`);
  const m = (await files()).find((f) => f.id === last.id);
  if (!m) throw new Error(`ملف الرجوع مفقود: ${last.id}`);
  await c.query(m.down);
  await c.query("DELETE FROM public.__store_migrations WHERE id = $1", [last.id]);
  if (!(await applied(c)).length) await c.query("DROP TABLE public.__store_migrations");
  else await c.query("ALTER TABLE store.stores FORCE ROW LEVEL SECURITY; ALTER TABLE store.customers FORCE ROW LEVEL SECURITY"); // العزل يعود كما كان
  return last.id;
});

export async function pendingMigrations() {
  const c = await pool.connect();
  try { const done = new Set((await applied(c)).map((r) => r.id)); return (await files()).map((f) => f.id).filter((i) => !done.has(i)); } finally { c.release(); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const cmd = process.argv[2] ?? "status";
  const run = async () => {
    if (cmd === "up") console.log("✓", (await migrateUp()).join(", ") || "لا جديد");
    else if (cmd === "down") console.log("✓ رجوع:", await migrateDown(process.argv.includes("--with-data")));
    else if (cmd === "status") console.log("هجرات غير مطبَّقة:", (await pendingMigrations()).join(", ") || "لا شيء");
    else throw new Error("up | down | status");
  };
  run().then(() => pool.end()).catch(async (e) => { console.error("✗", (e as Error).message); await pool.end(); process.exit(1); });
}
