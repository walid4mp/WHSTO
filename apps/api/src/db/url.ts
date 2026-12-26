import type { PoolConfig } from "pg";

const LOCAL = /^(localhost|127\.0\.0\.1|::1|\[::1\]|db|postgres)$/;

/** وصف القاعدة المتصل بها دون أي سر: للفحص والسجل */
export function describeDatabase(url: string) {
  const host = new URL(url).hostname;
  const provider = host.endsWith(".neon.tech") ? "neon" : /\.render\.com$|^dpg-/.test(host) ? "render" : LOCAL.test(host) ? "local" : "other";
  return { provider, pooled: host.split(".")[0].endsWith("-pooler") } as const;
}

/** الترحيلات تحتاج اتصالاً مباشراً؛ مضيف Neon المجمّع يختلف عن المباشر بلاحقة ‎-pooler فقط */
export function directUrl(url: string) {
  const u = new URL(url);
  if (u.hostname.endsWith(".neon.tech")) u.hostname = u.hostname.replace(/^([^.]+)-pooler\./, "$1.");
  return u.toString();
}

/**
 * الخادم يعمل دائماً عبر مجمّع Neon (PgBouncer) ولو كان الرابط المحفوظ مباشراً: اتصالات أقل، وتحمّل أكبر عند الازدحام.
 * DATABASE_POOLER=off يعيد الاتصال المباشر دون نشر جديد.
 */
export function pooledUrl(url: string, on = process.env.DATABASE_POOLER !== "off") {
  const u = new URL(url), [first, ...rest] = u.hostname.split(".");
  if (!on || !u.hostname.endsWith(".neon.tech") || first.endsWith("-pooler")) return url;
  u.hostname = [`${first}-pooler`, ...rest].join(".");
  return u.toString();
}

export function poolOptions(url: string): PoolConfig {
  const u = new URL(url);
  const neon = u.hostname.endsWith(".neon.tech");
  // Neon: TLS مع التحقق من الشهادة دائماً، مهما كانت قيمة sslmode في الرابط
  if (neon) for (const k of ["sslmode", "channel_binding"]) u.searchParams.delete(k);
  return {
    connectionString: u.toString(), ...(neon ? { ssl: { rejectUnauthorized: true }, enableChannelBinding: true } : {}),
    // مهلة تكفي لاستيقاظ Neon من السكون، ثم خطأ واضح بدل طلب معلّق
    connectionTimeoutMillis: 15_000, idleTimeoutMillis: 30_000, keepAlive: true,
  };
}
