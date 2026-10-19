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
  const email = `smoke-subs-${Date.now()}@dido.test`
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
  await prisma.payment.deleteMany({ where: { userId } })
  await prisma.boutique.deleteMany({ where: { userId } })
  await prisma.subscription.deleteMany({ where: { userId } })
  await prisma.user.delete({ where: { id: userId } })
}

async function authedJson(token: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` },
  })
  let body: any = null
  try {
    body = await res.json()
  } catch {
    body = null
  }
  return { status: res.status, body }
}

async function run() {
  const ctx = await setupTestUser()
  let createdPaymentId: string | null = null
  try {
    // (a) GET /users/me
    {
      const r = await authedJson(ctx.token, '/api/v1/users/me')
      assert(
        'a) GET /users/me 200 + shape',
        r.status === 200 &&
          !!r.body?.id &&
          !!r.body?.email &&
          r.body?.subscriptionTier === 'TRIAL' &&
          r.body?.accountStatus === 'ACTIVE' &&
          r.body?.subscription?.tier === 'TRIAL',
        `status=${r.status} body=${JSON.stringify(r.body).slice(0, 200)}`,
      )
    }

    // (b) GET /subscriptions/me
    {
      const r = await authedJson(ctx.token, '/api/v1/subscriptions/me')
      assert(
        'b) GET /subscriptions/me',
        r.status === 200 &&
          r.body?.tier === 'TRIAL' &&
          r.body?.canPay === true &&
          typeof r.body?.needsRenewal === 'boolean',
        `status=${r.status} body=${JSON.stringify(r.body)}`,
      )
    }

    // (c) GET /subscriptions/plans
    {
      const r = await authedJson(ctx.token, '/api/v1/subscriptions/plans')
      assert(
        'c) GET /subscriptions/plans',
        r.status === 200 &&
          Array.isArray(r.body?.plans) &&
          r.body.plans.length === 1 &&
          r.body.plans[0].id === 'STANDARD' &&
          r.body.plans[0].priceMillimes === 29000,
        `status=${r.status} body=${JSON.stringify(r.body)}`,
      )
    }

    // (d) GET /subscriptions/payments (empty)
    {
      const r = await authedJson(ctx.token, '/api/v1/subscriptions/payments')
      assert(
        'd) GET /subscriptions/payments empty',
        r.status === 200 &&
          Array.isArray(r.body?.data) &&
          r.body.data.length === 0 &&
          r.body.hasMore === false,
        `status=${r.status} body=${JSON.stringify(r.body)}`,
      )
    }

    // (e) POST /subscriptions/checkout STANDARD (real Paymee sandbox)
    {
      const r = await authedJson(ctx.token, '/api/v1/subscriptions/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ planId: 'STANDARD' }),
      })
      const ok =
        r.status === 200 &&
        typeof r.body?.paymentId === 'string' &&
        /^[0-9a-f-]{36}$/.test(r.body.paymentId) &&
        typeof r.body?.paymentUrl === 'string' &&
        r.body.paymentUrl.startsWith('https://sandbox.paymee.tn/gateway/')
      assert(
        'e1) POST /checkout STANDARD → paymentId+paymentUrl',
        ok,
        `status=${r.status} body=${JSON.stringify(r.body)}`,
      )
      if (ok) {
        createdPaymentId = r.body.paymentId
        const dbRow = await prisma.payment.findUnique({
          where: { id: r.body.paymentId },
        })
        assert(
          'e2) Payment row PENDING + providerToken set',
          !!dbRow &&
            dbRow.status === 'PENDING' &&
            !!dbRow.providerToken &&
            dbRow.providerToken.length > 0,
          `db=${JSON.stringify(dbRow)}`,
        )
      } else {
        assert('e2) Payment row PENDING + providerToken set', false, 'skipped (e1 failed)')
      }
    }

    // (f) POST /checkout PREMIUM → 400 INVALID_PLAN
    {
      const r = await authedJson(ctx.token, '/api/v1/subscriptions/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ planId: 'PREMIUM' }),
      })
      assert(
        'f) POST /checkout PREMIUM → 400 INVALID_PLAN',
        r.status === 400 &&
          (r.body?.code === 'BAD_REQUEST' || r.body?.message === 'INVALID_PLAN'),
        `status=${r.status} body=${JSON.stringify(r.body)}`,
      )
    }

    // (g) GET /payments now returns the PENDING row
    {
      const r = await authedJson(ctx.token, '/api/v1/subscriptions/payments')
      assert(
        'g) GET /payments shows PENDING checkout row',
        r.status === 200 &&
          Array.isArray(r.body?.data) &&
          r.body.data.length === 1 &&
          r.body.data[0].status === 'PENDING',
        `status=${r.status} body=${JSON.stringify(r.body)}`,
      )
    }
  } finally {
    if (createdPaymentId) {
      await prisma.payment.update({
        where: { id: createdPaymentId },
        data: { status: 'EXPIRED' },
      }).catch(() => {})
    }
    await teardown(ctx.user.id)
  }

  // (h) zero orphans
  const orphans = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT COUNT(*)::bigint AS count
    FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id
    WHERE s.id IS NULL AND u.deleted_at IS NULL
  `
  assert('h) zero orphans after cleanup', Number(orphans[0].count) === 0)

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
