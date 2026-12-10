import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    setupFiles: ["./test/env.ts"],
    fileParallelism: false,
    testTimeout: 20000,
    env: { NODE_ENV: "test", JWT_SECRET: "test-secret-test-secret", DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://lms:lms@localhost:5432/lms_test", UPLOAD_DIR: "/tmp/lms-test-uploads", FIELD_ENC_KEY: Buffer.alloc(32, 7).toString("base64") },
  },
});
