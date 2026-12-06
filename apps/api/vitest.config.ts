import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    env: {
      NODE_ENV: "test",
      DATABASE_URL: "postgres://whsto:whsto_dev@localhost:5432/whsto_test",
      MAIL_PROVIDER: "log",
      STORAGE_DIR: "./storage-test",
      BOOTSTRAP_SUPERADMIN_EMAIL: "root@whsto.test",
    },
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
  },
});
