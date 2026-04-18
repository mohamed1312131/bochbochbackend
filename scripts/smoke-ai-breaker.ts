import 'dotenv/config'

// Smoke test — exercises CircuitBreaker against real Redis.
// Run with: npm run smoke:breaker
//
// Covers: CLOSED → count failures → OPEN → wait cooldown → HALF_OPEN probe
// success/failure paths. Cleans up after itself.

import Redis from 'ioredis'
import { CircuitBreaker } from '../src/modules/ai/breaker/circuit-breaker.service'

const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  lazyConnect: true,
})

const PROVIDER = 'smoke-test-provider'

async function run() {
  await redis.connect()

  // ─── Setup: nuke any lingering test keys ─────────────────────────────────
  const pattern = `ai:breaker:${PROVIDER}:*`
  const existing = await redis.keys(pattern)
  if (existing.length > 0) {
    await redis.del(...existing)
    console.log(`Cleaned up ${existing.length} lingering key(s)`)
  }

  const breaker = new CircuitBreaker(redis)

  // ─── 1. Fresh state is CLOSED ────────────────────────────────────────────
  console.log('\n[1/9] Fresh breaker is CLOSED')
  const c1 = await breaker.check(PROVIDER)
  assert(c1.state === 'CLOSED', 'fresh state is CLOSED')
  assert(c1.openUntil === undefined, 'no openUntil when CLOSED')
  console.log(`      OK state=${c1.state}`)

  // ─── 2. recordSuccess in CLOSED is a no-op ───────────────────────────────
  console.log('\n[2/9] recordSuccess in CLOSED is a no-op')
  await breaker.recordSuccess(PROVIDER)
  const c2 = await breaker.check(PROVIDER)
  assert(c2.state === 'CLOSED', 'still CLOSED after success')
  console.log(`      OK state=${c2.state}`)

  // ─── 3. Record 4 failures → still CLOSED ─────────────────────────────────
  console.log('\n[3/9] Record 4 failures — still CLOSED')
  for (let i = 0; i < 4; i++) await breaker.recordFailure(PROVIDER)
  const c3 = await breaker.check(PROVIDER)
  assert(c3.state === 'CLOSED', '4 failures under threshold, still CLOSED')
  console.log(`      OK state=${c3.state}`)

  // ─── 4. Record 5th failure → OPEN ────────────────────────────────────────
  console.log('\n[4/9] 5th failure trips to OPEN')
  await breaker.recordFailure(PROVIDER)
  const c4 = await breaker.check(PROVIDER)
  assert(c4.state === 'OPEN', 'threshold hit, state is OPEN')
  assert(typeof c4.openUntil === 'string', 'openUntil is ISO string')
  assert(new Date(c4.openUntil!).getTime() > Date.now(), 'openUntil is in future')
  console.log(`      OK state=${c4.state} openUntil=${c4.openUntil}`)

  // ─── 5. Subsequent checks stay OPEN before cooldown ──────────────────────
  console.log('\n[5/9] Second check during cooldown still OPEN')
  const c5 = await breaker.check(PROVIDER)
  assert(c5.state === 'OPEN', 'still OPEN during cooldown')
  assert(c5.canProbe !== true, 'no probe granted during cooldown')
  console.log(`      OK state=${c5.state}`)

  // ─── 6. Force cooldown elapsed by shortcutting openUntil ─────────────────
  console.log('\n[6/9] Fast-forward past cooldown — check grants probe')
  // Directly manipulate openUntil to simulate 61 seconds passing
  const keys = await redis.keys(`ai:breaker:${PROVIDER}:*`)
  const openUntilKey = keys.find((k) => k.endsWith(':open_until'))!
  await redis.set(openUntilKey, (Date.now() - 1000).toString(), 'EX', 600)

  const c6 = await breaker.check(PROVIDER)
  assert(c6.state === 'HALF_OPEN', 'transitioned to HALF_OPEN')
  assert(c6.canProbe === true, 'first caller after cooldown gets probe')
  console.log(`      OK state=${c6.state} canProbe=${c6.canProbe}`)

  // ─── 7. Concurrent check during HALF_OPEN doesn't get probe ──────────────
  console.log('\n[7/9] Second check during HALF_OPEN is blocked')
  const c7 = await breaker.check(PROVIDER)
  assert(c7.state === 'HALF_OPEN', 'state is HALF_OPEN')
  assert(c7.canProbe !== true, 'second caller does NOT get probe')
  console.log(`      OK state=${c7.state} canProbe=${c7.canProbe ?? false}`)

  // ─── 8. recordSuccess during HALF_OPEN → back to CLOSED ──────────────────
  console.log('\n[8/9] Successful probe returns breaker to CLOSED')
  await breaker.recordSuccess(PROVIDER)
  const c8 = await breaker.check(PROVIDER)
  assert(c8.state === 'CLOSED', 'probe success → CLOSED')
  console.log(`      OK state=${c8.state}`)

  // ─── 9. Failed probe returns breaker to OPEN ─────────────────────────────
  console.log('\n[9/9] Failed probe returns to OPEN')
  // Trip it again
  for (let i = 0; i < 5; i++) await breaker.recordFailure(PROVIDER)
  // Fast-forward
  const keys9 = await redis.keys(`ai:breaker:${PROVIDER}:*`)
  const openUntilKey9 = keys9.find((k) => k.endsWith(':open_until'))!
  await redis.set(openUntilKey9, (Date.now() - 1000).toString(), 'EX', 600)
  // Get probe
  const probeCheck = await breaker.check(PROVIDER)
  assert(probeCheck.canProbe === true, 'got probe in round 2')
  // Probe fails
  await breaker.recordFailure(PROVIDER)
  const c9 = await breaker.check(PROVIDER)
  assert(c9.state === 'OPEN', 'failed probe returns to OPEN')
  console.log(`      OK state=${c9.state}`)

  // ─── Cleanup ─────────────────────────────────────────────────────────────
  const toDelete = await redis.keys(`ai:breaker:${PROVIDER}:*`)
  if (toDelete.length > 0) {
    await redis.del(...toDelete)
    console.log(`\nCleaned up ${toDelete.length} test key(s)`)
  }

  console.log('\nAll 9 circuit breaker smoke checks passed.')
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
