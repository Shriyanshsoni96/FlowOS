import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'], testTimeout: 90000, hookTimeout: 120000, fileParallelism: false,
    // Integration tests use an isolated database and skip the (slow) AI report; planning AI is tested via scripts/flagship.ts.
    env: { MONGODB_DB: 'flowos_test', FLOWOS_REPORT_AI: 'off' },
  },
});
