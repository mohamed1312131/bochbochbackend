/**
 * E2E tests for the F11 RFM nightly compute (NEW_FEATURES_SPEC §2.3).
 *
 * Seeds one boutique with 6 customers whose R/F/M positions are
 * designed to land each in a distinct segment after tertile bucketing.
 * Then exercises:
 *   - first-pass segment assignment lands each customer correctly
 *   - rfmUpdatedAt is stamped on every changed customer
 *   - idempotent re-run does NOT bump rfmUpdatedAt for unchanged
 *     customers (mirrors the F5 riskUpdatedAt rule)
 *   - boutique-level isolation (Bob's customers aren't touched by
 *     running Alice's compute)
 *
 * The seeded distribution (only the 5 scoring-eligible customers,
 * Customer F has 1 order and is auto-NEW):
 *
 *  Customer | days_silent | orders | spent  | expected
 *  ---------|-------------|--------|--------|----------
 *  A        |   3         |   10   | 200000 | CHAMPION
 *  B        |   3         |    2   |  20000 | PROMISING
 *  C        |  90         |    6   |  90000 | AT_RISK
 *  D        |  90         |    2   |  16000 | DORMANT
 *  E        |  30         |    8   | 144000 | LOYAL
 *  F        |   1         |    1   |  10000 | NEW (insufficient signal)
 *
 *  Sorted days [3, 3, 30, 90, 90] → tertile cuts at 3 and 30
 *    A,B days=3  → R=3  ;  E days=30 → R=2  ;  C,D days=90 → R=1
 *  Sorted orders [2, 2, 6, 8, 10] → cuts at 2 and 6
 *    B,D orders=2 → F=1  ;  C=6 → F=2  ;  E=8 → F=3  ;  A=10 → F=3
 *  Sorted spent [16000, 20000, 90000, 144000, 200000] → cuts at 20000 and 90000
 *    D=16000 → M=1 ; B=20000 → M=1 ; C=90000 → M=2 ; E=144000 → M=3 ; A=200000 → M=3
 *
 *  → A: R=3 F=3 M=3 → CHAMPION
 *  → B: R=3 F=1 M=1 → PROMISING
 *  → C: R=1 F=2 M=2 → AT_RISK
 *  → D: R=1 F=1 M=1 → DORMANT
 *  → E: R=2 F=3 M=3 → LOYAL
 *  → F: <2 orders   → NEW
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  buildTestApp,
  closeTestApp,
  seedAuthenticatedUser,
  deleteTestUser,
} from '../../test-helpers/e2e-helpers'
import { prismaUnsafe } from '../../plugins/prisma'
import { computeRfmForBoutique } from '../rfm-compute'
import type { FastifyInstance } from 'fastify'

let app: FastifyInstance
let alice: Awaited<ReturnType<typeof seedAuthenticatedUser>>
let bob: Awaited<ReturnType<typeof seedAuthenticatedUser>>

interface SeededCustomer {
  id: string
  expectedSegment: string
  label: string
}

const customers: Record<string, SeededCustomer> = {}

beforeAll(async () => {
  app = await buildTestApp()
  alice = await seedAuthenticatedUser({ boutiqueName: 'Alice RFM Shop' })
  bob = await seedAuthenticatedUser({ boutiqueName: 'Bob RFM Shop' })

  await seedCustomer('A', { daysAgo: 3, orderCount: 10, spendEach: 20000 })
  await seedCustomer('B', { daysAgo: 3, orderCount: 2, spendEach: 10000 })
  await seedCustomer('C', { daysAgo: 90, orderCount: 6, spendEach: 15000 })
  await seedCustomer('D', { daysAgo: 90, orderCount: 2, spendEach: 8000 })
  await seedCustomer('E', { daysAgo: 30, orderCount: 8, spendEach: 18000 })
  await seedCustomer('F', { daysAgo: 1, orderCount: 1, spendEach: 10000 })

  customers.A.expectedSegment = 'CHAMPION'
  customers.B.expectedSegment = 'PROMISING'
  customers.C.expectedSegment = 'AT_RISK'
  customers.D.expectedSegment = 'DORMANT'
  customers.E.expectedSegment = 'LOYAL'
  customers.F.expectedSegment = 'NEW'

  // Bob has one customer with 5 orders — should stay NEW after running
  // Alice's compute (tenant isolation).
  await seedCustomer('Bob-only', {
    daysAgo: 5,
    orderCount: 5,
    spendEach: 30000,
    boutique: bob,
  })
})

afterAll(async () => {
  await deleteTestUser(alice.userId)
  await deleteTestUser(bob.userId)
  await closeTestApp()
})

async function seedCustomer(
  label: string,
  opts: {
    daysAgo: number
    orderCount: number
    spendEach: number
    boutique?: Awaited<ReturnType<typeof seedAuthenticatedUser>>
  },
) {
  const owner = opts.boutique ?? alice
  const phone = `+216${Math.floor(20000000 + Math.random() * 80000000)}`
  const customer = await prismaUnsafe.customer.create({
    data: {
      name: `RFM customer ${label}`,
      phone,
      userId: owner.userId,
      boutiqueId: owner.boutiqueId,
    },
  })

  // Create N orders, the most recent stamped at (now - daysAgo).
  // The older orders are stamped at -2*daysAgo etc. so they're behind
  // the cutoff and don't influence MAX(created_at).
  const now = Date.now()
  for (let i = 0; i < opts.orderCount; i++) {
    const ageDays = opts.daysAgo + i * 30
    const createdAt = new Date(now - ageDays * 24 * 60 * 60 * 1000)
    const order = await prismaUnsafe.order.create({
      data: {
        userId: owner.userId,
        boutiqueId: owner.boutiqueId,
        customerId: customer.id,
        status: 'DELIVERED',
        totalRevenue: opts.spendEach,
        totalCost: Math.floor(opts.spendEach / 2),
      },
    })
    await prismaUnsafe.$executeRaw`
      UPDATE orders SET created_at = ${createdAt}
      WHERE id = ${order.id}::uuid
    `
  }

  customers[label] = {
    id: customer.id,
    expectedSegment: 'NEW',
    label,
  }
}

describe('computeRfmForBoutique — segment assignment', () => {
  let firstRunAt: Date

  it('first pass: every customer lands in the expected segment', async () => {
    firstRunAt = new Date()
    const summary = await computeRfmForBoutique(
      prismaUnsafe,
      alice.boutiqueId,
    )

    expect(summary.boutiqueId).toBe(alice.boutiqueId)
    expect(summary.customerCount).toBe(6)

    for (const key of ['A', 'B', 'C', 'D', 'E', 'F'] as const) {
      const c = customers[key]
      const dbRow = await prismaUnsafe.customer.findUniqueOrThrow({
        where: { id: c.id },
      })
      expect(
        dbRow.rfmSegment,
        `Customer ${c.label} expected ${c.expectedSegment} but got ${dbRow.rfmSegment}`,
      ).toBe(c.expectedSegment)
      // Customer F lands on NEW, which is the column default — no
      // change, no rfmUpdatedAt stamp. Every other customer moved
      // off NEW and should have a fresh timestamp.
      if (c.expectedSegment === 'NEW') {
        expect(dbRow.rfmUpdatedAt).toBeNull()
      } else {
        expect(dbRow.rfmUpdatedAt).not.toBeNull()
        expect(dbRow.rfmUpdatedAt!.getTime()).toBeGreaterThanOrEqual(
          firstRunAt.getTime() - 1000,
        )
      }
    }
  })

  it("doesn't touch Bob's customer (tenant isolation)", async () => {
    const bobCustomer = await prismaUnsafe.customer.findUniqueOrThrow({
      where: { id: customers['Bob-only'].id },
    })
    expect(bobCustomer.rfmSegment).toBe('NEW')
    expect(bobCustomer.rfmUpdatedAt).toBeNull()
  })

  it('idempotent re-run does NOT bump rfmUpdatedAt when segment unchanged', async () => {
    const before = await prismaUnsafe.customer.findMany({
      where: {
        id: { in: Object.values(customers).map((c) => c.id) },
      },
      select: { id: true, rfmSegment: true, rfmUpdatedAt: true },
    })
    // Sleep 1ms to ensure stampedAt would differ if we did stamp.
    await new Promise((r) => setTimeout(r, 1))

    await computeRfmForBoutique(prismaUnsafe, alice.boutiqueId)

    const after = await prismaUnsafe.customer.findMany({
      where: {
        id: { in: Object.values(customers).map((c) => c.id) },
      },
      select: { id: true, rfmSegment: true, rfmUpdatedAt: true },
    })

    for (const row of after) {
      const prior = before.find((b) => b.id === row.id)!
      expect(row.rfmSegment).toBe(prior.rfmSegment)
      expect(row.rfmUpdatedAt?.toISOString()).toBe(
        prior.rfmUpdatedAt?.toISOString(),
      )
    }
  })

  it('summary segmentCounts match the seeded distribution', async () => {
    const summary = await computeRfmForBoutique(
      prismaUnsafe,
      alice.boutiqueId,
    )
    expect(summary.segmentCounts.CHAMPION).toBe(1)
    expect(summary.segmentCounts.PROMISING).toBe(1)
    expect(summary.segmentCounts.AT_RISK).toBe(1)
    expect(summary.segmentCounts.DORMANT).toBe(1)
    expect(summary.segmentCounts.LOYAL).toBe(1)
    expect(summary.segmentCounts.NEW).toBe(1)
    // The third call should be a no-op.
    expect(summary.changed).toBe(0)
  })
})
