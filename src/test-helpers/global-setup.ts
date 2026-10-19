/**
 * Vitest globalSetup — runs ONCE before any test file imports anything.
 *
 * Swap DATABASE_URL → DATABASE_URL_TEST so every Prisma client (and the
 * env validator in src/config/env.ts) connects to the test database.
 *
 * Without this, tests would write to the dev database and either pollute
 * real data or fail due to FK / unique conflicts with prior dev rows.
 *
 * Side effect: also asserts the test DB URL is set to a *_test database
 * so an accidental prod-URL injection cannot wipe production tables.
 */
import 'dotenv/config'

export default async function setup() {
  const testUrl = process.env.DATABASE_URL_TEST
  if (!testUrl) {
    throw new Error(
      'DATABASE_URL_TEST is required for the e2e suite. ' +
        'Add it to .env (e.g. postgresql://user@localhost:5432/social_commerce_test).',
    )
  }
  if (!testUrl.includes('_test')) {
    throw new Error(
      `Refusing to run tests against ${testUrl}. ` +
        'The DATABASE_URL_TEST connection string must contain "_test" in the database name.',
    )
  }

  // Override DATABASE_URL for the entire vitest worker pool. This must
  // happen before any module that imports `env` is evaluated.
  process.env.DATABASE_URL = testUrl
  // Tests don't run a Redis-backed server; force a deterministic env so
  // env.ts validation passes even if Redis isn't reachable.
  process.env.NODE_ENV = process.env.NODE_ENV ?? 'test'
  // Required by src/config/env.ts; harmless dummy in tests.
  process.env.JWT_SECRET = process.env.JWT_SECRET ?? 'test-jwt-secret-must-be-32-chars-long-x'
  process.env.API_BASE_URL = process.env.API_BASE_URL ?? 'http://localhost:3000'
}
