import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { config } from "../config.js";
import { pooledUrl, poolOptions } from "./url.js";
import * as schema from "./schema.js";

export const pool = new pg.Pool({ ...poolOptions(pooledUrl(config.DATABASE_URL)), max: config.DATABASE_POOL_MAX });
// Neon يقطع الاتصالات الخاملة عند السكون أو الصيانة. دون هذا المستمع يُسقط الانقطاع الخادم كله
const onError = (e: Error & { code?: string }) => console.error(`[db] connection lost: ${e.code ?? e.name}`);
pool.on("error", onError);
pool.on("connect", (c) => c.on("error", onError));
export const db = drizzle(pool, { schema });
export type DB = typeof db;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type DBOrTx = DB | Tx;
export { schema };
