import 'dotenv/config'
// Smoke test — exercises QuotaService against real Redis.
// Run with: npm run smoke:quota
//
// Tests all three tiers (TRIAL, FREE, PRO) across one feature.
// Cleans up after itself — deletes the test keys at the end.

import Redis from 'ioredis'
import { QuotaService, type QuotaFeature } from '../src/modules/ai/quota/quota.service'

const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  lazyConnect: true,
})

const TEST_USER_ID = '00000000-0000-0000-0000-00000000dead'
const TEST_FEATURE: QuotaFeature = 'analyze'

async function run() {
  await redis.connect()
  const quota = new QuotaService(redis)

  // ─── Setup: nuke any lingering test keys ─────────────────────────────────
  const pattern = `ai:quota:${TEST_USER_ID}:*`
  const existing = await redis.keys(pattern)
  if (existing.length > 0) {
    await redis.del(...existing)
    console.log(`Cleaned up ${existing.length} lingering test key(s)`)
  }

  // ─── 1. Fresh TRIAL user — first check ───────────────────────────────────
  console.log('\n[1/7] Fresh TRIAL user check')
  const c1 = await quota.check(TEST_USER_ID, 'TRIAL', TEST_FEATURE)
  assert(c1.allowed === true, 'fresh check is allowed')
  assert(c1.used === 0, 'fresh used is 0')
  assert(c1.limit === 15, 'TRIAL analyze limit is 15')
  assert(c1.remaining === 15, 'fresh remaining is 15')
  assert(typeof c1.resetAt === 'string', 'resetAt is ISO string')
  assert(new Date(c1.resetAt).getTime() > Date.now(), 'resetAt is in future')
  console.log(`      OK limit=${c1.limit} resetAt=${c1.resetAt.slice(0, 10)}`)

  // ─── 2. Increment three times ────────────────────────────────────────────
  console.log('\n[2/7] Increment 3 times')
  await quota.increment(TEST_USER_ID, TEST_FEATURE)
  await quota.increment(TEST_USER_ID, TEST_FEATURE)
  await quota.increment(TEST_USER_ID, TEST_FEATURE)
  const c2 = await quota.check(TEST_USER_ID, 'TRIAL', TEST_FEATURE)
  assert(c2.used === 3, 'used is 3 after three increments')
  assert(c2.remaining === 12, 'remaining is 12')
  assert(c2.allowed === true, 'still allowed')
  console.log(`      OK used=${c2.used} remaining=${c2.remaining}`)

  // ─── 3. Same user as FREE tier — stricter limits ────────────────────────
  console.log('\n[3/7] Same user checked as FREE tier')
  const c3 = await quota.check(TEST_USER_ID, 'FREE', TEST_FEATURE)
  assert(c3.used === 3, 'used is still 3 (shared counter)')
  assert(c3.limit === 2, 'FREE analyze limit is 2')
  assert(c3.allowed === false, '3 used vs 2 limit = not allowed')
  assert(c3.remaining === 0, 'remaining is 0 (max(0, -1))')
  console.log(`      OK blocked as FREE: used=${c3.used} limit=${c3.limit}`)

  // ─── 4. PRO tier — very generous ─────────────────────────────────────────
  console.log('\n[4/7] Same user checked as PRO tier')
  const c4 = await quota.check(TEST_USER_ID, 'PRO', TEST_FEATURE)
  assert(c4.limit === 1000, 'PRO analyze limit is 1000')
  assert(c4.allowed === true, 'PRO: still allowed')
  assert(c4.remaining === 997, 'PRO remaining is 997')
  console.log(`      OK PRO: used=${c4.used} remaining=${c4.remaining}`)

  // ─── 5. Feature disabled for tier (FREE enhance = 0) ────────────────────
  console.log('\n[5/7] FREE tier on disabled feature (enhance=0)')
  const c5 = await quota.check(TEST_USER_ID, 'FREE', 'enhance')
  assert(c5.allowed === false, 'disabled feature not allowed')
  assert(c5.limit === 0, 'limit is 0')
  assert(c5.used === 0, 'used is 0 (no Redis call needed)')
  console.log(`      OK disabled feature blocked`)

  // ─── 6. Reset time is first of next month at 00:00 Tunis ────────────────
  console.log('\n[6/7] Reset timestamp sanity')
  const resetDate = new Date(c1.resetAt)
  assert(resetDate.getUTCDate() === 1 || resetDate.getUTCDate() === 30 || resetDate.getUTCDate() === 31,
    'reset is at month boundary')
  console.log(`      OK reset at ${c1.resetAt}`)

  // ─── 7. Redis key TTL is set ─────────────────────────────────────────────
  console.log('\n[7/7] Redis key has TTL')
  const key = `ai:quota:${TEST_USER_ID}:${TEST_FEATURE}:${new Date().toISOString().slice(0, 7).replace('-', '')}`
  const ttl = await redis.ttl(key)
  assert(ttl > 0, `TTL is positive (got ${ttl})`)
  assert(ttl <= 40 * 24 * 60 * 60, 'TTL is <= 40 days')
  console.log(`      OK TTL = ${ttl}s (~${Math.floor(ttl / 86400)} days)`)

  // ─── Cleanup ─────────────────────────────────────────────────────────────
  const keysToDelete = await redis.keys(`ai:quota:${TEST_USER_ID}:*`)
  if (keysToDelete.length > 0) {
    await redis.del(...keysToDelete)
    console.log(`\nCleaned up ${keysToDelete.length} test key(s)`)
  }

  console.log('\nAll 7 quota smoke checks passed.')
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
    await redis.quit()
  })