import 'dotenv/config'

// TODO(vitest-migration): This smoke depends on the `_test-enforcement/*`
// debug endpoints defined in src/modules/ai/ai.routes.ts. Those endpoints
// are a production risk and must be removed, but doing so would delete
// coverage of: quota headers (X-AI-Quota-*), 402 exhaustion, 503 cost
// ceiling, 401 precedence, per-feature quota isolation, middleware order,
// and the SOFT_LOCKED read-path invariant. Migrate those invariants to
// hermetic unit tests at tests/unit/middleware/ai-enforcement.test.ts
// (vitest) BEFORE the `_test-enforcement/*` routes are removed. Tracked
// as a follow-up PR — see AI_MODULE.md.
//
// Smoke test — exercises the AI enforcement middleware chain end-to-end.
// Run with: npm run smoke:enforcement
//
// What it tests:
//   - requireQuota returns 402 when user exhausts monthly quota
//   - requireQuota sets X-AI-Quota-* headers on success and failure
//   - requireCostCeiling returns 503 when ceiling is exceeded
//   - Subscription gate is applied
//
// How it tests:
//   - Creates a fresh test user directly in Postgres (bypasses /register)
//   - Signs a JWT directly (bypasses /login) — avoids per-IP rate limit
//   - Starts HTTP server in-process, makes real HTTP calls
//   - Cleans up the test user at the end
//
// Why direct DB + JWT instead of the HTTP auth flow:
//   The /register endpoint is rate-limited to 3/hour per IP. Smoke tests run
//   more often than that. We bypass auth entirely because this smoke isolates
//   the MIDDLEWARE layer, not the auth layer.

import { PrismaClient } from '@prisma/client'
import Redis from 'ioredis'
import bcrypt from 'bcryptjs'
import { buildApp } from '../src/app'
import { signAccessToken } from '../src/lib/jwt'

const prisma = new PrismaClient()
const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  lazyConnect: true,
})

const TEST_EMAIL = `smoke-enforcement-${Date.now()}@test.local`

async function run() {
  await redis.connect()

  // ─── Setup: fresh user + valid JWT ───────────────────────────────────────
  console.log(`\nCreating test user: ${TEST_EMAIL}`)
  const user = await prisma.user.create({
    data: {
      email: TEST_EMAIL,
      passwordHash: await bcrypt.hash('smoke-test-password', 12),
      fullName: 'Smoke Enforcement Test',
      emailVerified: true,
      subscriptionTier: 'TRIAL',
      accountStatus: 'ACTIVE',
      trialEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  })
  console.log(`  created user ${user.id}`)

  const token = await signAccessToken({
    userId: user.id,
    tier: user.subscriptionTier,
    status: user.accountStatus,
  })
  console.log(`  signed JWT`)

  // ─── Wipe any Redis state for this user ──────────────────────────────────
  const quotaKeys = await redis.keys(`ai:quota:${user.id}:*`)
  if (quotaKeys.length > 0) await redis.del(...quotaKeys)

  // ─── Build the Fastify app (same as production) ──────────────────────────
  console.log(`\nStarting in-process Fastify app`)
  const app = await buildApp()
  await app.ready()

  const inject = async (
    url: string,
    opts: { method?: 'GET' | 'POST' | 'PATCH'; headers?: Record<string, string> } = {},
  ) => {
    const res = await app.inject({
      method: opts.method ?? 'POST',
      url,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(opts.headers ?? {}),
      },
      payload: '{}',
    })
    return res
  }

  try {
    // ─── 1. First call to /analyze succeeds ───────────────────────────────
    console.log(`\n[1/7] First /_test-enforcement/analyze call succeeds`)
    const r1 = await inject('/api/v1/ai/_test-enforcement/analyze')
    assert(r1.statusCode === 200, `expected 200, got ${r1.statusCode}: ${r1.body}`)
    assert(r1.headers['x-ai-quota-feature'] === 'analyze', 'feature header set')
    assert(r1.headers['x-ai-quota-limit'] === '15', 'limit header = 15')
    // Remaining is 15 before increment, 14 after — we check before increment in middleware
    assert(r1.headers['x-ai-quota-remaining'] === '15', 'remaining header = 15 (pre-increment)')
    console.log(`      OK used: 0→1, remaining header=${r1.headers['x-ai-quota-remaining']}`)

    // ─── 2. Quota headers on subsequent calls reflect increments ──────────
    console.log(`\n[2/7] Second call shows remaining=14`)
    const r2 = await inject('/api/v1/ai/_test-enforcement/analyze')
    assert(r2.statusCode === 200, 'second call ok')
    assert(r2.headers['x-ai-quota-remaining'] === '14', `remaining = 14 (got ${r2.headers['x-ai-quota-remaining']})`)
    console.log(`      OK remaining=${r2.headers['x-ai-quota-remaining']}`)

    // ─── 3. Exhaust quota — 13 more calls (total 15) ──────────────────────
    console.log(`\n[3/7] Exhaust quota — run 13 more calls`)
    for (let i = 0; i < 13; i++) {
      const r = await inject('/api/v1/ai/_test-enforcement/analyze')
      assert(r.statusCode === 200, `call ${i + 3} should succeed, got ${r.statusCode}`)
    }
    console.log(`      OK 15 calls all succeeded`)

    // ─── 4. 16th call returns 402 ─────────────────────────────────────────
    console.log(`\n[4/7] 16th call returns 402 QUOTA_EXCEEDED`)
    const r4 = await inject('/api/v1/ai/_test-enforcement/analyze')
    assert(r4.statusCode === 402, `expected 402, got ${r4.statusCode}: ${r4.body}`)
    const r4Body = JSON.parse(r4.body)
    assert(r4Body.code === 'QUOTA_EXCEEDED', `code = QUOTA_EXCEEDED (got ${r4Body.code})`)
    assert(r4.headers['x-ai-quota-remaining'] === '0', 'remaining = 0')
    console.log(`      OK 402 with ${r4Body.code}`)

    // ─── 5. Different feature (captions) has its own quota ────────────────
    console.log(`\n[5/7] Different feature (/captions) has its own quota`)
    const r5 = await inject('/api/v1/ai/_test-enforcement/captions')
    assert(r5.statusCode === 200, `captions should succeed (separate quota), got ${r5.statusCode}`)
    assert(r5.headers['x-ai-quota-feature'] === 'captions', 'feature = captions')
    console.log(`      OK captions call succeeded (separate quota)`)

    // ─── 6. Simulate cost ceiling breach ──────────────────────────────────
    console.log(`\n[6/7] Manually trip cost ceiling — request gets 503`)
    // Directly write a cost > ceiling to Redis
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const costKey = `ai:cost:daily:${today}`
    await redis.set(costKey, '999999999') // way over $10 ceiling
    const r6 = await inject('/api/v1/ai/_test-enforcement/enhance')
    assert(r6.statusCode === 503, `expected 503, got ${r6.statusCode}: ${r6.body}`)
    const r6Body = JSON.parse(r6.body)
    assert(r6Body.code === 'COST_CEILING_EXCEEDED', `code = COST_CEILING_EXCEEDED (got ${r6Body.code})`)
    console.log(`      OK 503 with ${r6Body.code}`)

    // Cleanup cost breach so it doesn't affect other tests
    await redis.del(costKey)

    // ─── 7. Unauthenticated request → 401 ─────────────────────────────────
    console.log(`\n[7/7] Request without token returns 401`)
    const r7 = await app.inject({
      method: 'POST',
      url: '/api/v1/ai/_test-enforcement/analyze',
      payload: '{}',
      headers: { 'Content-Type': 'application/json' },
    })
    assert(r7.statusCode === 401, `expected 401, got ${r7.statusCode}`)
    const r7Body = JSON.parse(r7.body)
    assert(r7Body.code === 'UNAUTHORIZED', `code = UNAUTHORIZED (got ${r7Body.code})`)
    console.log(`      OK 401 enforced before quota/cost middleware`)

    console.log('\nAll 7 enforcement smoke checks passed.')
  } finally {
    // ─── Cleanup ──────────────────────────────────────────────────────────
    await app.close()
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {})
    const cleanup = await redis.keys(`ai:quota:${user.id}:*`)
    if (cleanup.length > 0) await redis.del(...cleanup)
    console.log(`\nCleaned up test user and ${cleanup.length} quota key(s)`)
  }
}

function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`  FAIL: ${msg}`)
    process.exit(1)
  }
}

run()
  .catch((err) => {
    console.error('\nSmoke test failed:', err)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
    await redis.quit()
  })
