import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://whsto:whsto_dev@localhost:5432/whsto_test",
      MAIL_PROVIDER: "log",
      STORAGE_DIR: "./storage-test",
      // حد صغير في الاختبارات حتى نجرّب رفض الملف الكبير (413) دون ملفات ضخمة
      MAX_UPLOAD_MB: "20",
      BOOTSTRAP_SUPERADMIN_EMAIL: "root@whsto.test",
      // مفاتيح اختبار فقط: توقيع رموز LiveKit محلياً والتحقق من توقيع webhooks بمساعد Stripe الرسمي
      LIVEKIT_URL: "ws://127.0.0.1:7880", LIVEKIT_API_KEY: "testkey", LIVEKIT_API_SECRET: "testsecret-testsecret-testsecret-01", RTC_LEAVE_GRACE_MS: "0", PRESENCE_GRACE_MS: "150",
      GAME_QUIZ_REVEAL_MS: "300", GAME_QUIZ_LEAD_MS: "200", GAME_REFLEX_LEAD_MS: "100", GAME_REFLEX_MIN_WAIT_MS: "50", GAME_AUTOSTART_MS: "400",
      STRIPE_SECRET_KEY: "sk_test_dummy_for_signature_tests", STRIPE_WEBHOOK_SECRET: "whsec_test_secret",
    },
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
  },
});
