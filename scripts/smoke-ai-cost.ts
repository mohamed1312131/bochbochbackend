import 'dotenv/config'
// Smoke test — exercises CostTracker against real Redis.
// Run with: npm run smoke:cost
//
// Cleans up after itself — deletes test keys at the end.

import Redis from 'ioredis'
import { CostTracker } from '../src/modules/ai/cost/cost-tracker.service'

const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  lazyConnect: true,
})

const TEST_USER_ID = '00000000-0000-0000-0000-00000000cafe'
const CEILING_USD = 10 // $10 = 1,000,000 millicents

async function run() {
  await redis.connect()

  // ─── Setup ───────────────────────────────────────────────────────────────
  const pattern = `ai:cost:*:${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`
  const existing = await redis.keys(pattern)
  if (existing.length > 0) {
    await redis.del(...existing)
    console.log(`Cleaned up ${existing.length} lingering key(s)`)
  }

  // Per-user key might exist from a previous run — nuke that too
  const userPattern = `ai:cost:user:${TEST_USER_ID}:*`
  const userKeys = await redis.keys(userPattern)
  if (userKeys.length > 0) {
    await redis.del(...userKeys)
  }

  const tracker = new CostTracker(redis, CEILING_USD)

  // ─── 1. Fresh day → allowed, spent=0 ────────────────────────────────────
  console.log('\n[1/6] Fresh day check')
  const c1 = await tracker.check()
  // Allow any value < ceiling because another test may have run first today
  assert(c1.allowed === true, 'allowed when under ceiling')
  assert(c1.ceilingMillicents === 1_000_000, 'ceiling is $10 = 1,000,000 millicents')
  assert(typeof c1.resetAt === 'string', 'resetAt is ISO string')
  const priorSpend = c1.spentMillicents
  console.log(`      OK spent=${priorSpend} ceiling=${c1.ceilingMillicents}`)

  // ─── 2. Record a small cost ──────────────────────────────────────────────
  console.log('\n[2/6] Record 500 millicents ($0.005)')
  await tracker.record(500, TEST_USER_ID)
  const c2 = await tracker.check()
  assert(c2.spentMillicents === priorSpend + 500, `spent went up by 500 (got ${c2.spentMillicents - priorSpend})`)
  assert(c2.allowed === true, 'still allowed')
  console.log(`      OK spent=${c2.spentMillicents}`)

  // ─── 3. Record costs that push near ceiling ──────────────────────────────
  console.log('\n[3/6] Record costs to approach ceiling')
  const needed = c2.ceilingMillicents - c2.spentMillicents - 100 // leave 100 under ceiling
  await tracker.record(needed, TEST_USER_ID)
  const c3 = await tracker.check()
  assert(c3.spentMillicents === c2.ceilingMillicents - 100, `spent near ceiling (got ${c3.spentMillicents})`)
  assert(c3.allowed === true, 'still allowed at ceiling - 100')
  console.log(`      OK spent=${c3.spentMillicents} (100 under ceiling)`)

  // ─── 4. Push over the ceiling ────────────────────────────────────────────
  console.log('\n[4/6] Push over ceiling')
  await tracker.record(500, TEST_USER_ID)
  const c4 = await tracker.check()
  assert(c4.spentMillicents > c4.ceilingMillicents, 'spent > ceiling')
  assert(c4.allowed === false, 'blocked when over ceiling')
  console.log(`      OK blocked: spent=${c4.spentMillicents} ceiling=${c4.ceilingMillicents}`)

  // ─── 5. Zero-cost record is a no-op ──────────────────────────────────────
  console.log('\n[5/6] Zero-cost record is no-op')
  const before5 = c4.spentMillicents
  await tracker.record(0, TEST_USER_ID)
  const c5 = await tracker.check()
  assert(c5.spentMillicents === before5, 'zero cost did not change counter')
  console.log(`      OK spent unchanged: ${c5.spentMillicents}`)

  // ─── 6. Negative cost is rejected ────────────────────────────────────────
  console.log('\n[6/6] Negative cost is rejected')
  const before6 = c5.spentMillicents
  await tracker.record(-100, TEST_USER_ID)
  const c6 = await tracker.check()
  assert(c6.spentMillicents === before6, 'negative cost did not change counter')
  console.log(`      OK negative cost rejected`)

  // ─── Cleanup ─────────────────────────────────────────────────────────────
  const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  const globalKey = `ai:cost:daily:${todayStr}`
  const userKey = `ai:cost:user:${TEST_USER_ID}:${todayStr}`
  await redis.del(globalKey, userKey)
  console.log('\nCleaned up 2 test keys')

  console.log('\nAll 6 cost tracker smoke checks passed.')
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