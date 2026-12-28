import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4000),
  HOST: z.string().default("0.0.0.0"),
  // على Render يُضبط RENDER_EXTERNAL_URL تلقائياً، فتكون روابط الوسائط صحيحة دون إعداد يدوي
  PUBLIC_API_URL: z.string().default(process.env.RENDER_EXTERNAL_URL ?? "http://localhost:4000"),
  /** عناوين الوسطاء الموثوقين (CIDR مفصولة بفواصل). الافتراضي: الشبكات الداخلية وCloudflare. لا تضبطه دون سبب */
  TRUSTED_PROXIES: z.string().optional(),
  /** WHSTO STORE: معطّل افتراضياً. يحتاج أيضاً تشغيل store:migrate up يدوياً */
  STORE_ENABLED: z.enum(["true", "false"]).default("false"),
  /** عنوان موقع المتجر كما يفتحه الناس: لروابط المعاينة وخريطة الموقع */
  STORE_WEB_URL: z.url().default("https://store.whsto.com"),
  /** عناوين مزودي الدفع والتوصيل للمتاجر. لا تُغيَّر إلا في الاختبار */
  CHARGILY_BASE: z.url().default("https://pay.chargily.net"), YALIDINE_BASE: z.url().default("https://api.yalidine.app"), ZREXPRESS_BASE: z.url().default("https://procolis.com/api_v1"),
  /** العنوان العام لموقع WHSTO SOCIAL (روابط المشاركة والدعوات والمحفظة) */
  PUBLIC_WEB_URL: z.string().default("https://www.whsto.com/WHSTO.SOCIAL"),
  WEB_ORIGINS: z.string().default("http://localhost:5173,http://localhost:5174,http://localhost:5175"),
  DATABASE_URL: z.string().default("postgres://whsto:whsto_dev@localhost:5432/whsto"),
  /** اتصال مباشر (بلا pooler) للترحيلات. على Neon يُشتق تلقائياً من DATABASE_URL */
  DATABASE_URL_DIRECT: z.string().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(2).max(100).default(20),
  REDIS_URL: z.string().optional(),
  JWT_SECRET: z.string().min(32).default("dev-only-insecure-jwt-secret-change-me-0000"),
  /** مفتاح 32 بايت (hex) لتشفير أسرار 2FA وغيرها */
  DATA_ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i).default("0".repeat(64)),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(30),
  // البريد
  // smtp | resend | brevo | log — ملاحظة: خطط Render المجانية تحجب منافذ SMTP، فاستخدم resend أو brevo (عبر HTTPS)
  MAIL_PROVIDER: z.enum(["smtp", "resend", "brevo", "log"]).default("log"),
  RESEND_API_KEY: z.string().optional(),
  BREVO_API_KEY: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default("WHSTO <no-reply@whsto.com>"),
  // عنوان المرسل وحده (مثل security@whsto.com) بعد توثيقه لدى مزوّد البريد؛ الاسم يُختار حسب نوع الرسالة
  MAIL_FROM_ADDRESS: z.string().email().optional(),
  // التخزين
  STORAGE_DIR: z.string().default("./storage"),
  // تخزين دائم متوافق مع S3 (Cloudflare R2 / AWS S3 / Backblaze B2 …). بدونه تبقى الملفات على القرص المحلي
  S3_BUCKET: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default("auto"),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  // تشغيل الفيديو والصوت مباشرة من التخزين الدائم برابط موقّع مؤقت بدل تمريره عبر الخادم ("0" لإيقافه)
  MEDIA_REDIRECT: z.string().optional(),
  /** مسار ffmpeg/ffprobe مخصص؛ وإلا يُستخدم الموجود في PATH ثم النسخة المضمّنة */
  FFMPEG_PATH: z.string().optional(),
  FFPROBE_PATH: z.string().optional(),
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
  // الذكاء الاصطناعي: Gemini هو الأساسي، وClaude اختياري. GEMINI_MODEL اختياري (وإلا يُختار أحدث Flash متاح للمفتاح)
  // Firebase Admin: حساب خدمة كنص JSON/Base64 أو مسار ملف؛ وإلا يُبحث عنه في Render Secret Files (/etc/secrets)
  FIREBASE_SERVICE_ACCOUNT: z.string().optional(),
  FIREBASE_SERVICE_ACCOUNT_FILE: z.string().optional(),
  // Expo Push Service: رمز الوصول اختياري (فقط مع Enhanced push security)، والعنوان قابل للتغيير للاختبار
  EXPO_ACCESS_TOKEN: z.string().optional(),
  EXPO_PUSH_URL: z.string().url().optional(),
  GEMINI_API_KEY: z.string().optional(),
  /** بحث GIF في المحادثات: يكفي أحدهما؛ دون مفتاح يُخفى زر GIF ولا يُعرض زر وهمي */
  GIPHY_API_KEY: z.string().optional(),
  TENOR_API_KEY: z.string().optional(),
  /** للاختبار فقط: عنوان بديل لمزود GIF */
  GIF_API_BASE: z.string().url().optional(),
  GEMINI_MODEL: z.string().optional(),
  AI_PROVIDER: z.enum(["gemini", "anthropic"]).optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  // الاتصالات اللحظية (LiveKit)
  LIVEKIT_URL: z.string().optional(),
  LIVEKIT_API_KEY: z.string().optional(),
  LIVEKIT_API_SECRET: z.string().optional(),
  /** مهلة عودة طرف المكالمة بعد انقطاع اتصاله بـ LiveKit (تبديل الشبكة) قبل احتساب خروجه */
  RTC_LEAVE_GRACE_MS: z.coerce.number().min(0).default(15_000),
  /** مهلة قبل إعلان «غير متصل» بعد خروج التطبيق للخلفية أو انقطاع قصير (تمنع الوميض والحالات الخاطئة) */
  PRESENCE_GRACE_MS: z.coerce.number().min(0).default(10_000),
  // اقتصاد المنصة
  DIAMONDS_PER_COIN_PERCENT: z.coerce.number().min(0).max(100).default(50),
  DIAMOND_VALUE_MICROS_USD: z.coerce.number().default(5000), // 1 ماسة = 0.005$
  PAYOUT_MIN_DIAMONDS: z.coerce.number().default(10000),
  BOOTSTRAP_SUPERADMIN_EMAIL: z.string().optional(),
  // صندوق فريق الدعم: تصله طلبات الدعم ذات الأولوية (موثّقو WHSTO). اختياري
  SUPPORT_EMAIL: z.string().email().optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("إعدادات البيئة غير صالحة:", parsed.error.issues);
  process.exit(1);
}
export const config = parsed.data;
// موقع المتجر يُسمح له تلقائياً حين يُفعَّل، بعنوانه الحالي ونطاقه الخاص معاً (فلا ينقطع أثناء الانتقال بينهما)، دون المساس بقائمة WEB_ORIGINS
if (config.STORE_ENABLED === "true") config.WEB_ORIGINS = [...new Set([...config.WEB_ORIGINS.split(",").map((s) => s.trim()), new URL(config.STORE_WEB_URL).origin, ...(config.NODE_ENV === "production" ? ["https://store.whsto.com"] : [])])].join(",");
export const isProd = config.NODE_ENV === "production";

if (isProd) {
  if (config.JWT_SECRET.startsWith("dev-only")) throw new Error("JWT_SECRET must be set in production");
  if (/^0+$/.test(config.DATA_ENCRYPTION_KEY)) throw new Error("DATA_ENCRYPTION_KEY must be set in production");
  // مزود "log" يكتب رموز التحقق في السجلات: ممنوع في الإنتاج
  const mailOk = (config.MAIL_PROVIDER === "smtp" && config.SMTP_HOST) || (config.MAIL_PROVIDER === "resend" && config.RESEND_API_KEY) || (config.MAIL_PROVIDER === "brevo" && (config.BREVO_API_KEY || config.SMTP_PASS?.startsWith("xkeysib-")));
  if (!mailOk) throw new Error("A real mail provider is required in production: MAIL_PROVIDER=smtp (SMTP_HOST), resend (RESEND_API_KEY) or brevo (BREVO_API_KEY)");
}
