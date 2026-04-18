import 'dotenv/config'
// Smoke test — exercises AiService session CRUD end-to-end against the real DB.
// Run with: npm run smoke:sessions
// Expected: all checks green, exit code 0.
//
// WARNING: This creates and abandons a real session row. Safe to re-run.
// Cleans up after itself (marks its created sessions abandoned).

import { PrismaClient } from '@prisma/client'
import Redis from 'ioredis'
import { AiService } from '../src/modules/ai/ai.service'

const prisma = new PrismaClient()
const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  lazyConnect: true,
})

async function run() {
  await redis.connect()
  const ai = new AiService(prisma, redis)

  // Find a user to test against — pick any existing user.
  const user = await prisma.user.findFirst({ where: { deletedAt: null } })
  if (!user) {
    console.error('No users in database. Register one before running this smoke test.')
    process.exit(1)
  }
  console.log(`Using user: ${user.email} (${user.id})`)

  // ─── Cleanup first — abandon any lingering ACTIVE sessions ───────────────
  console.log('\nCleaning up any lingering active sessions...')
  const stale = await prisma.aiSession.findMany({
    where: { userId: user.id, status: 'ACTIVE' },
  })
  for (const s of stale) {
    await prisma.aiSession.update({
      where: { id: s.id },
      data: { status: 'ABANDONED', abandonedAt: new Date() },
    })
  }
  console.log(`  abandoned ${stale.length} lingering session(s)`)

  // ─── 1. Create session ───────────────────────────────────────────────────
  console.log('\n[1/6] createSession — fresh session')
  const s1 = await ai.createSession(user.id, {
    clientMetadata: { appVersion: '0.1.0', locale: 'fr-TN' },
  })
  assert(s1.status === 'ACTIVE', 's1.status is ACTIVE')
  assert(s1.productId === null, 's1.productId is null (no product attached)')
  assert(typeof s1.startedAt === 'string', 's1.startedAt is ISO string')
  console.log(`      OK session id: ${s1.id}`)

  // ─── 2. Create again → returns existing (idempotent) ─────────────────────
  console.log('\n[2/6] createSession — should return existing')
  const s2 = await ai.createSession(user.id, {})
  assert(s2.id === s1.id, 's2.id matches s1.id (same session returned)')
  console.log(`      OK same session returned: ${s2.id}`)

  // ─── 3. getSession ───────────────────────────────────────────────────────
  console.log('\n[3/6] getSession')
  const s3 = await ai.getSession(s1.id, user.id)
  assert(s3.id === s1.id, 'getSession returns same id')
  assert(s3.status === 'ACTIVE', 'status still ACTIVE')
  console.log(`      OK`)

  // ─── 4. listActiveSessions ───────────────────────────────────────────────
  console.log('\n[4/6] listActiveSessions')
  const list = await ai.listActiveSessions(user.id)
  assert(list.length === 1, 'exactly one active session')
  assert(list[0]!.id === s1.id, 'list contains our session')
  console.log(`      OK count: ${list.length}`)

  // ─── 5. touchSession ─────────────────────────────────────────────────────
  console.log('\n[5/6] touchSession')
  const before = s3.lastActivityAt
  await new Promise((r) => setTimeout(r, 50))
  await ai.touchSession(s1.id)
  const touched = await ai.getSession(s1.id, user.id)
  assert(
    new Date(touched.lastActivityAt).getTime()
      > new Date(before).getTime(),
    'lastActivityAt advanced',
  )
  console.log(`      OK lastActivityAt advanced`)

  // ─── 6. abandonSession ───────────────────────────────────────────────────
  console.log('\n[6/6] abandonSession')
  const abandoned = await ai.abandonSession(s1.id, user.id)
  assert(abandoned.status === 'ABANDONED', 'status is ABANDONED')
  assert(typeof abandoned.abandonedAt === 'string', 'abandonedAt set')
  // Second abandon is idempotent
  const abandoned2 = await ai.abandonSession(s1.id, user.id)
  assert(abandoned2.status === 'ABANDONED', 'second abandon is idempotent')
  console.log(`      OK session abandoned`)

  console.log('\nAll 6 session CRUD smoke checks passed.')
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
