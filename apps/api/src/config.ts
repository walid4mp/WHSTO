import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4000),
  HOST: z.string().default("0.0.0.0"),
  PUBLIC_API_URL: z.string().default("http://localhost:4000"),
  WEB_ORIGINS: z.string().default("http://localhost:5173,http://localhost:5174,http://localhost:5175"),
  DATABASE_URL: z.string().default("postgres://whsto:whsto_dev@localhost:5432/whsto"),
  REDIS_URL: z.string().optional(),
  JWT_SECRET: z.string().min(32).default("dev-only-insecure-jwt-secret-change-me-0000"),
  /** مفتاح 32 بايت (hex) لتشفير أسرار 2FA وغيرها */
  DATA_ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i).default("0".repeat(64)),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(30),
  // البريد
  MAIL_PROVIDER: z.enum(["smtp", "log"]).default("log"),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default("WHSTO <no-reply@whsto.com>"),
  // التخزين
  STORAGE_DIR: z.string().default("./storage"),
  MAX_UPLOAD_MB: z.coerce.number().default(200),
  // Google
  GOOGLE_CLIENT_IDS: z.string().optional(),
  // المدفوعات
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  GOOGLE_PLAY_PACKAGE_NAME: z.string().optional(),
  GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: z.string().optional(),
  APPLE_BUNDLE_ID: z.string().optional(),
  APPLE_ISSUER_ID: z.string().optional(),
  APPLE_KEY_ID: z.string().optional(),
  APPLE_PRIVATE_KEY: z.string().optional(),
  APPLE_ENVIRONMENT: z.enum(["Sandbox", "Production"]).default("Sandbox"),
  /** شهادة Apple Root CA - G3 (PEM أو DER بترميز base64) لتثبيت سلسلة توقيع رسائل App Store */
  APPLE_ROOT_CA_G3: z.string().optional(),
  // APNs (إشعارات iOS) — مفتاح Auth Key بصيغة .p8 من حساب Apple Developer
  APNS_KEY_ID: z.string().optional(),
  APNS_TEAM_ID: z.string().optional(),
  APNS_PRIVATE_KEY: z.string().optional(),
  APNS_PRODUCTION: z.enum(["true", "false"]).default("false"),
  // الذكاء الاصطناعي
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  // الاتصالات اللحظية (LiveKit)
  LIVEKIT_URL: z.string().optional(),
  LIVEKIT_API_KEY: z.string().optional(),
  LIVEKIT_API_SECRET: z.string().optional(),
  // اقتصاد المنصة
  DIAMONDS_PER_COIN_PERCENT: z.coerce.number().min(0).max(100).default(50),
  DIAMOND_VALUE_MICROS_USD: z.coerce.number().default(5000), // 1 ماسة = 0.005$
  PAYOUT_MIN_DIAMONDS: z.coerce.number().default(10000),
  BOOTSTRAP_SUPERADMIN_EMAIL: z.string().optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("إعدادات البيئة غير صالحة:", parsed.error.issues);
  process.exit(1);
}
export const config = parsed.data;
export const isProd = config.NODE_ENV === "production";

if (isProd) {
  if (config.JWT_SECRET.startsWith("dev-only")) throw new Error("JWT_SECRET must be set in production");
  if (/^0+$/.test(config.DATA_ENCRYPTION_KEY)) throw new Error("DATA_ENCRYPTION_KEY must be set in production");
  // مزود "log" يكتب رموز التحقق في السجلات: ممنوع في الإنتاج
  if (config.MAIL_PROVIDER !== "smtp" || !config.SMTP_HOST) throw new Error("MAIL_PROVIDER=smtp with SMTP_HOST is required in production");
}
