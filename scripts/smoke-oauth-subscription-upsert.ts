import 'dotenv/config'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

type Result = { name: string; pass: boolean; detail?: string }
const results: Result[] = []
function assert(name: string, cond: boolean, detail?: string) {
  results.push({ name, pass: cond, detail })
}

async function upsertSub(userId: string) {
  return prisma.subscription.upsert({
    where: { userId },
    create: {
      userId,
      tier: 'TRIAL',
      status: 'ACTIVE',
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 30 * 86400 * 1000),
    },
    update: {},
  })
}

async function run() {
  // (a/b) existing-sub user — upsert must be a no-op
  const existing = await prisma.user.findFirst({
    where: { deletedAt: null, subscription: { isNot: null } },
    include: { subscription: true },
  })
  if (!existing || !existing.subscription) {
    throw new Error('No existing user with subscription found in DB.')
  }
  const before = existing.subscription
  const totalSubsBefore = await prisma.subscription.count()

  await upsertSub(existing.id)

  const after = await prisma.subscription.findUnique({ where: { userId: existing.id } })
  const totalSubsAfter = await prisma.subscription.count()

  assert(
    'a) upsert on existing-sub user did not change row',
    !!after &&
      after.id === before.id &&
      after.tier === before.tier &&
      after.status === before.status &&
      after.currentPeriodStart?.getTime() === before.currentPeriodStart?.getTime() &&
      after.currentPeriodEnd?.getTime() === before.currentPeriodEnd?.getTime(),
    `before tier=${before.tier} status=${before.status} | after tier=${after?.tier} status=${after?.status}`,
  )
  assert(
    'b) no new subscription row created',
    totalSubsAfter === totalSubsBefore,
    `before=${totalSubsBefore} after=${totalSubsAfter}`,
  )

  // (c) missing-sub user — upsert must create
  const tempEmail = `smoke-oauth-${Date.now()}@dido.test`
  const tempUser = await prisma.user.create({
    data: {
      email: tempEmail,
      subscriptionTier: 'TRIAL',
      accountStatus: 'ACTIVE',
      emailVerified: true,
    },
  })

  const tStart = Date.now()
  await upsertSub(tempUser.id)
  const created = await prisma.subscription.findUnique({ where: { userId: tempUser.id } })
  const expectedEnd = tStart + 30 * 86400 * 1000

  assert(
    'c) upsert on missing-sub user created TRIAL/ACTIVE row with ~30d period',
    !!created &&
      created.tier === 'TRIAL' &&
      created.status === 'ACTIVE' &&
      Math.abs((created.currentPeriodEnd?.getTime() ?? 0) - expectedEnd) < 60_000,
    `tier=${created?.tier} status=${created?.status} end=${created?.currentPeriodEnd?.toISOString()}`,
  )

  // (d) cleanup + zero orphans
  await prisma.subscription.delete({ where: { userId: tempUser.id } })
  await prisma.user.delete({ where: { id: tempUser.id } })

  const orphans = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT COUNT(*)::bigint AS count
    FROM users u
    LEFT JOIN subscriptions s ON s.user_id = u.id
    WHERE s.id IS NULL AND u.deleted_at IS NULL
  `
  assert('d) zero orphans after cleanup', Number(orphans[0].count) === 0, String(orphans[0].count))

  for (const r of results) {
    console.log(`${r.pass ? '✓' : '✗'} ${r.name}${r.pass ? '' : ` — ${r.detail}`}`)
  }
  const passed = results.filter((r) => r.pass).length
  console.log(`\n${passed}/${results.length} passed`)
  await prisma.$disconnect()
  process.exit(passed === results.length ? 0 : 1)
}

run().catch(async (e) => {
  console.error(e)
  await prisma.$disconnect()
  process.exit(1)
})
