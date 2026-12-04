import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // UI tests drive a real in-process Postgres, which is slower than the old SQLite file.
    testTimeout: 20000,
    hookTimeout: 30000,
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts', 'apps/*/test/**/*.test.tsx'],
  },
});
