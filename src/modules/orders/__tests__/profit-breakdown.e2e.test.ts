/**
 * E2E tests for the per-order profitBreakdown field on GET /orders/:id.
 *
 * Covers:
 *   - empty exchanges → exchangeCost = 0
 *   - single exchange → cost lines summed
 *   - multiple exchanges → cost lines summed across all
 *   - negative priceDifference → exchangeCost reduced (or net gain)
 *   - marginPercent rounded to 1 decimal
 *   - salePrice = 0 → marginPercent = 0 (no div-by-zero)
 *   - netProfit formula: sale − productCost − shipping − discount − exchange
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  buildTestApp,
  closeTestApp,
  call,
  seedAuthenticatedUser,
  deleteTestUser,
} from '../../../test-helpers/e2e-helpers'
import { prismaUnsafe } from '../../../plugins/prisma'
import { redis } from '../../../plugins/redis'
import type { FastifyInstance } from 'fastify'

let app: FastifyInstance
let alice: Awaited<ReturnType<typeof seedAuthenticatedUser>>

let aliceProductId: string
let aliceVariantId: string
let aliceProduct2Id: string
let aliceVariant2Id: string

beforeAll(async () => {
  app = await buildTestApp()
  const keys = await redis.keys('rl:*')
  if (keys.length) await redis.del(keys)

  alice = await seedAuthenticatedUser({ boutiqueName: 'Alice Profit Shop' })

  const a1 = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'Profit item',
      baseCostPrice: 5000,
      baseSellPrice: 12000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `PROFIT-1-${Date.now()}`,
          stockQuantity: 50,
          onHandQuantity: 50,
        },
      },
    },
    include: { variants: true },
  })
  aliceProductId = a1.id
  aliceVariantId = a1.variants[0]!.id

  const a2 = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'Profit item 2',
      baseCostPrice: 4000,
      baseSellPrice: 9000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `PROFIT-2-${Date.now()}`,
          stockQuantity: 20,
          onHandQuantity: 20,
        },
      },
    },
    include: { variants: true },
  })
  aliceProduct2Id = a2.id
  aliceVariant2Id = a2.variants[0]!.id
})

afterAll(async () => {
  await deleteTestUser(alice.userId)
  await closeTestApp()
})

const aliceHeaders = () => ({ ...alice.authHeader, ...alice.boutiqueHeader })

async function createOrder(opts: {
  qty?: number
  shippingCost?: number
  discountAmount?: number
}) {
  const res = await call(app, {
    method: 'POST',
    url: '/api/v1/orders',
    headers: aliceHeaders(),
    payload: {
      customer: {
        name: 'Profit buyer',
        phone: `+216${Math.floor(20000000 + Math.random() * 80000000)}`,
      },
      items: [
        {
          productId: aliceProductId,
          variantId: aliceVariantId,
          quantity: opts.qty ?? 1,
          unitPrice: 12000,
        },
      ],
      shippingCost: opts.shippingCost ?? 0,
      discountAmount: opts.discountAmount ?? 0,
      adSpend: 0,
    },
  })
  if (res.statusCode !== 201) {
    throw new Error(`order create failed: ${res.statusCode} ${res.body}`)
  }
  return res.json().id as string
}

async function getOrder(id: string) {
  const res = await call(app, {
    method: 'GET',
    url: `/api/v1/orders/${id}`,
    headers: aliceHeaders(),
  })
  expect(res.statusCode).toBe(200)
  return res.json()
}

async function transitionTo(orderId: string, status: string) {
  const res = await call(app, {
    method: 'PATCH',
    url: `/api/v1/orders/${orderId}/status`,
    headers: aliceHeaders(),
    payload: { status },
  })
  if (res.statusCode !== 200) {
    throw new Error(`transition to ${status} failed: ${res.statusCode} ${res.body}`)
  }
}

async function createExchange(
  orderId: string,
  costs: {
    returnShippingCost?: number
    redeliveryCost?: number
    priceDifference?: number
  } = {},
) {
  const res = await call(app, {
    method: 'POST',
    url: `/api/v1/orders/${orderId}/exchanges`,
    headers: aliceHeaders(),
    payload: {
      newProductId: aliceProduct2Id,
      newVariantId: aliceVariant2Id,
      ...costs,
    },
  })
  if (res.statusCode !== 201) {
    throw new Error(`exchange create failed: ${res.statusCode} ${res.body}`)
  }
}

describe('profitBreakdown shape', () => {
  it('order with no exchanges → exchangeCost = 0, formula matches', async () => {
    const orderId = await createOrder({
      qty: 2,
      shippingCost: 7000,
      discountAmount: 1000,
    })
    const body = await getOrder(orderId)

    expect(body.profitBreakdown).toBeDefined()
    const pb = body.profitBreakdown
    expect(pb.salePrice).toBe(24000) // 12000 × 2
    // productCost is whatever the SALE captured. Don't hardcode —
    // verify formula consistency instead.
    expect(pb.shippingCost).toBe(7000)
    expect(pb.discountApplied).toBe(1000)
    expect(pb.exchangeCost).toBe(0)
    expect(pb.netProfit).toBe(
      pb.salePrice -
        pb.productCost -
        pb.shippingCost -
        pb.discountApplied -
        pb.exchangeCost,
    )
    // 1 decimal place rounding
    expect(Number.isInteger(pb.marginPercent * 10)).toBe(true)
  })
})

describe('profitBreakdown — single exchange', () => {
  it('sums returnShipping + redelivery + priceDifference into exchangeCost', async () => {
    const orderId = await createOrder({})
    await transitionTo(orderId, 'CONFIRMED')
    await transitionTo(orderId, 'SHIPPED')
    await transitionTo(orderId, 'DELIVERED')
    await createExchange(orderId, {
      returnShippingCost: 5000,
      redeliveryCost: 4000,
      priceDifference: 2000,
    })

    const body = await getOrder(orderId)
    expect(body.profitBreakdown.exchangeCost).toBe(11000)
  })

  it('null cost fields contribute 0', async () => {
    const orderId = await createOrder({})
    await transitionTo(orderId, 'CONFIRMED')
    await transitionTo(orderId, 'SHIPPED')
    await transitionTo(orderId, 'DELIVERED')
    await createExchange(orderId, {})
    const body = await getOrder(orderId)
    expect(body.profitBreakdown.exchangeCost).toBe(0)
  })
})

describe('profitBreakdown — multiple exchanges', () => {
  it('sums cost lines across all non-deleted exchanges', async () => {
    const orderId = await createOrder({})
    await transitionTo(orderId, 'CONFIRMED')
    await transitionTo(orderId, 'SHIPPED')
    await transitionTo(orderId, 'DELIVERED')
    await createExchange(orderId, { returnShippingCost: 3000 })
    await createExchange(orderId, { redeliveryCost: 2000 })
    await createExchange(orderId, { priceDifference: 1500 })

    const body = await getOrder(orderId)
    expect(body.profitBreakdown.exchangeCost).toBe(6500)
  })
})

describe('profitBreakdown — signed priceDifference', () => {
  it('negative priceDifference reduces exchangeCost (cheaper replacement)', async () => {
    const orderId = await createOrder({})
    await transitionTo(orderId, 'CONFIRMED')
    await transitionTo(orderId, 'SHIPPED')
    await transitionTo(orderId, 'DELIVERED')
    await createExchange(orderId, {
      returnShippingCost: 3000,
      priceDifference: -5000, // new item 5000 cheaper
    })

    const body = await getOrder(orderId)
    expect(body.profitBreakdown.exchangeCost).toBe(-2000) // 3000 + (-5000)
    // Net gain shows up as a higher netProfit (subtracting a negative
    // adds, per the formula).
  })
})

describe('profitBreakdown — marginPercent', () => {
  it('rounds to 1 decimal', async () => {
    const orderId = await createOrder({
      qty: 3,
      shippingCost: 1500,
      discountAmount: 500,
    })
    const body = await getOrder(orderId)
    const pb = body.profitBreakdown
    // marginPercent should be representable as X.Y
    const x10 = pb.marginPercent * 10
    expect(Math.abs(x10 - Math.round(x10))).toBeLessThan(0.0001)
  })

  it('salePrice = 0 → marginPercent = 0 (no div-by-zero)', async () => {
    // Direct DB seed because the API rejects 0-revenue orders.
    const customer = await prismaUnsafe.customer.create({
      data: {
        userId: alice.userId,
        boutiqueId: alice.boutiqueId,
        name: 'Zero buyer',
        phone: `+216${Math.floor(20000000 + Math.random() * 80000000)}`,
      },
    })
    const o = await prismaUnsafe.order.create({
      data: {
        userId: alice.userId,
        boutiqueId: alice.boutiqueId,
        customerId: customer.id,
        status: 'PENDING',
        source: 'MANUAL',
        totalRevenue: 0,
        totalCost: 0,
        shippingCost: 0,
        discountAmount: 0,
        adSpend: 0,
      },
    })
    const body = await getOrder(o.id)
    expect(body.profitBreakdown.marginPercent).toBe(0)
    expect(body.profitBreakdown.netProfit).toBe(0)
  })
})
