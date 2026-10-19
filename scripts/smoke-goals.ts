import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import * as bcrypt from 'bcryptjs'

const prisma = new PrismaClient()
const BASE = 'http://localhost:3000'

type Result = { name: string; pass: boolean; detail?: string }
const results: Result[] = []
function assert(name: string, cond: boolean, detail?: string) {
  results.push({ name, pass: cond, detail })
}

async function setupTestUser() {
  const email = `smoke-goals-${Date.now()}@dido.test`
  const password = 'TestPass1234!'
  const hash = await bcrypt.hash(password, 12)
  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: {
        email,
        passwordHash: hash,
        subscriptionTier: 'TRIAL',
        accountStatus: 'ACTIVE',
        emailVerified: true,
        trialEndsAt: new Date(Date.now() + 30 * 86400 * 1000),
      },
    })
    await tx.subscription.create({
      data: {
        userId: u.id,
        tier: 'TRIAL',
        status: 'ACTIVE',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 86400 * 1000),
      },
    })
    await tx.boutique.create({ data: { userId: u.id, name: 'Boutique principale' } })
    return u
  })
  const loginRes = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  const loginJson: any = await loginRes.json()
  return { user, token: loginJson.accessToken as string }
}

async function teardown(userId: string) {
  await prisma.goal.deleteMany({
    where: { boutique: { userId } },
  })
  await prisma.boutique.deleteMany({ where: { userId } })
  await prisma.subscription.deleteMany({ where: { userId } })
  await prisma.user.delete({ where: { id: userId } })
}

async function authed(
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: any }> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` },
  })
  let body: any = null
  try { body = await res.json() } catch { /* empty */ }
  return { status: res.status, body }
}

async function run() {
  const ctx = await setupTestUser()
  try {
    // (a) no active goal → null
    {
      const r = await authed(ctx.token, '/api/v1/goals')
      assert('a) GET / no active → null', r.status === 200 && r.body === null,
        `status=${r.status} body=${JSON.stringify(r.body)}`)
    }

    // (b) create TRACKED REVENUE
    let goalId: string | null = null
    {
      const r = await authed(ctx.token, '/api/v1/goals', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'TRACKED', goalType: 'REVENUE', targetValue: 5000 }),
      })
      const ok = r.status === 201 && r.body?.id && r.body?.status === 'ACTIVE'
      assert('b) POST / TRACKED REVENUE → 201 ACTIVE', ok,
        `status=${r.status} body=${JSON.stringify(r.body)}`)
      if (ok) goalId = r.body.id
    }

    // (c) GET / returns active goal with progress
    {
      const r = await authed(ctx.token, '/api/v1/goals')
      const ok =
        r.status === 200 &&
        typeof r.body?.currentValue === 'number' && r.body.currentValue >= 0 &&
        typeof r.body?.daysRemaining === 'number' &&
        r.body.daysRemaining >= 1 && r.body.daysRemaining <= 30 &&
        typeof r.body?.progressPercent === 'number' &&
        r.body.progressPercent >= 0 && r.body.progressPercent <= 100
      assert('c) GET / shows progress shape', ok,
        `body=${JSON.stringify(r.body)}`)
    }

    // (d) POST / again → 409 ACTIVE_GOAL_EXISTS
    {
      const r = await authed(ctx.token, '/api/v1/goals', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'TRACKED', goalType: 'ORDERS', targetValue: 10 }),
      })
      assert('d) second active → 409', r.status === 409,
        `status=${r.status} body=${JSON.stringify(r.body)}`)
    }

    // (e) skip
    {
      const r = await authed(ctx.token, `/api/v1/goals/${goalId}/skip`, {
        method: 'PATCH',
      })
      const dbRow = goalId ? await prisma.goal.findUnique({ where: { id: goalId } }) : null
      assert('e) PATCH /skip → 200 + status SKIPPED',
        r.status === 200 && dbRow?.status === 'SKIPPED',
        `status=${r.status} dbStatus=${dbRow?.status}`)
    }

    // (f) history contains skipped
    {
      const r = await authed(ctx.token, '/api/v1/goals/history')
      const has = Array.isArray(r.body?.data) &&
        r.body.data.some((g: any) => g.id === goalId && g.status === 'SKIPPED')
      assert('f) /history contains skipped goal', r.status === 200 && has,
        `status=${r.status} body=${JSON.stringify(r.body)}`)
    }

    // (g) create SELF_REPORT
    let selfId: string | null = null
    {
      const r = await authed(ctx.token, '/api/v1/goals', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kind: 'SELF_REPORT',
          label: '+100 abonnés Facebook',
          targetValue: 100,
        }),
      })
      const ok = r.status === 201 && r.body?.kind === 'SELF_REPORT'
      assert('g) POST / SELF_REPORT → 201', ok,
        `status=${r.status} body=${JSON.stringify(r.body)}`)
      if (ok) selfId = r.body.id
    }

    // (h) self-report achieved=true
    {
      const r = await authed(ctx.token, `/api/v1/goals/${selfId}/self-report`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ achieved: true }),
      })
      const dbRow = selfId ? await prisma.goal.findUnique({ where: { id: selfId } }) : null
      assert('h) self-report achieved=true → COMPLETED',
        r.status === 200 && dbRow?.selfReportAchieved === true && dbRow?.status === 'COMPLETED',
        `status=${r.status} dbStatus=${dbRow?.status} achieved=${dbRow?.selfReportAchieved}`)
    }

    // (i) self-report twice → 409
    {
      const r = await authed(ctx.token, `/api/v1/goals/${selfId}/self-report`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ achieved: false }),
      })
      assert('i) second self-report → 409', r.status === 409,
        `status=${r.status} body=${JSON.stringify(r.body)}`)
    }
  } finally {
    await teardown(ctx.user.id)
  }

  // (j) zero orphans (still expected — boutique has at most one user)
  const orphans = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT COUNT(*)::bigint AS count
    FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id
    WHERE s.id IS NULL AND u.deleted_at IS NULL
  `
  assert('j) zero orphans after cleanup', Number(orphans[0].count) === 0)

  for (const r of results) {
    console.log(`${r.pass ? '✓' : '✗'} ${r.name}${r.pass ? '' : ` — ${r.detail ?? ''}`}`)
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
