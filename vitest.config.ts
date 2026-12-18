import { defineConfig } from 'vitest/config';

const common = { testTimeout: 30_000, hookTimeout: 300_000, fileParallelism: false };

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts'],
          exclude: ['**/*.integration.test.ts', 'node_modules/**'],
          ...common,
        },
      },
      {
        // Starts Postgres and Redpanda in Docker once (see test/global-setup.ts).
        test: {
          name: 'integration',
          include: ['test/**/*.integration.test.ts'],
          globalSetup: ['test/global-setup.ts'],
          ...common,
        },
      },
    ],
  },
});
