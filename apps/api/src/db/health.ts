import { config } from "../config.js";
import { pool } from "./index.js";
import { describeDatabase, pooledUrl } from "./url.js";

/** حالة القاعدة: مزوّد واتصال وأعداد فقط، بلا مضيف ولا أسرار */
export async function dbHealth() {
  const info = describeDatabase(pooledUrl(config.DATABASE_URL));
  const t = Date.now();
  try {
    const { rows } = await pool.query<{ migrations: number; tables: number }>(`SELECT (SELECT count(*)::int FROM drizzle.__drizzle_migrations) AS migrations,
      (SELECT count(*)::int FROM pg_tables WHERE schemaname IN ('public', 'drizzle')) AS tables`);
    return { ok: true, ...info, ...rows[0], latencyMs: Date.now() - t };
  } catch (e) {
    return { ok: false, ...info, error: (e as { code?: string }).code ?? "unreachable" };
  }
}
