import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    reporters: ['verbose'],
    // globalSetup runs ONCE before all suites; switches DATABASE_URL to
    // DATABASE_URL_TEST (must be a *_test database — see helper).
    globalSetup: ['./src/test-helpers/global-setup.ts'],
    // Each E2E suite seeds + tears down its own user; running suites
    // serially makes setup/teardown deterministic and avoids cross-suite
    // race conditions on shared Redis rate-limit keys.
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    testTimeout: 15_000,
    hookTimeout: 30_000,
  },
})
