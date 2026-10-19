/**
 * E2E tests for Feature 12 — Order list flag data (FLUTTER_SPEC §2.9).
 *
 * GET /orders must expose, on every lean row, the 5 signals the
 * Flutter side derives flag pills from:
 *   - customerTags (string[])
 *   - customerIsBlocked (bool)
 *   - customerCodEnabled (bool)
 *   - hasActiveReturn (bool)
 *   - hasActiveExchange (bool)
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

beforeAll(async () => {
  app = await buildTestApp()
  const keys = await redis.keys('rl:*')
  if (keys.length) await redis.del(keys)

  alice = await seedAuthenticatedUser({ boutiqueName: 'Alice Flags Shop' })

  const p = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'Flag-test item',
      baseCostPrice: 5000,
      baseSellPrice: 12000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `FLAGS-${Date.now()}`,
          stockQuantity: 100,
          onHandQuantity: 100,
        },
      },
    },
    include: { variants: true },
  })
  aliceProductId = p.id
  aliceVariantId = p.variants[0]!.id
})

afterAll(async () => {
  await deleteTestUser(alice.userId)
  await closeTestApp()
})

const aliceHeaders = () => ({ ...alice.authHeader, ...alice.boutiqueHeader })

async function createOrder(overrides: { phone?: string } = {}) {
  const phone =
    overrides.phone ??
    `+216${Math.floor(20000000 + Math.random() * 80000000)}`
  const res = await call(app, {
    method: 'POST',
    url: '/api/v1/orders',
    headers: aliceHeaders(),
    payload: {
      customer: { name: 'Flag buyer', phone },
      items: [
        {
          productId: aliceProductId,
          variantId: aliceVariantId,
          quantity: 1,
          unitPrice: 12000,
        },
      ],
      shippingCost: 0,
      discountAmount: 0,
      adSpend: 0,
    },
  })
  if (res.statusCode !== 201) {
    throw new Error(`order create failed: ${res.statusCode} ${res.body}`)
  }
  return {
    orderId: res.json().id as string,
    customerId: res.json().customer.id as string,
  }
}

describe('GET /orders — F12 flag data', () => {
  it('plain order: all flags false-ish, tags empty, codEnabled true', async () => {
    const { orderId } = await createOrder()
    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/orders?limit=20',
      headers: aliceHeaders(),
    })
    expect(res.statusCode).toBe(200)
    const row = (res.json().data as any[]).find((r) => r.id === orderId)
    expect(row).toBeTruthy()
    expect(row.customerTags).toEqual([])
    expect(row.customerIsBlocked).toBe(false)
    expect(row.customerCodEnabled).toBe(true)
    expect(row.hasActiveReturn).toBe(false)
    expect(row.hasActiveExchange).toBe(false)
  })

  it('customer with tags surfaces them on every order', async () => {
    const { orderId, customerId } = await createOrder()
    await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/profile`,
      headers: aliceHeaders(),
      payload: { tags: ['VIP', 'Grossiste'] },
    })

    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/orders?limit=20',
      headers: aliceHeaders(),
    })
    const row = (res.json().data as any[]).find((r) => r.id === orderId)
    expect(row.customerTags).toEqual(['VIP', 'Grossiste'])
  })

  it('blocked customer surfaces customerIsBlocked=true', async () => {
    const { orderId, customerId } = await createOrder()
    await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/toggles`,
      headers: aliceHeaders(),
      payload: { isBlocked: true, blockReason: 'Test' },
    })
    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/orders?limit=20',
      headers: aliceHeaders(),
    })
    const row = (res.json().data as any[]).find((r) => r.id === orderId)
    expect(row.customerIsBlocked).toBe(true)
  })

  it('customer with codEnabled=false surfaces it', async () => {
    const { orderId, customerId } = await createOrder()
    await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/toggles`,
      headers: aliceHeaders(),
      payload: { codEnabled: false },
    })
    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/orders?limit=20',
      headers: aliceHeaders(),
    })
    const row = (res.json().data as any[]).find((r) => r.id === orderId)
    expect(row.customerCodEnabled).toBe(false)
  })

  it('hasActiveReturn flips when a PENDING return is created', async () => {
    const { orderId } = await createOrder()
    // Move SHIPPED → DELIVERED first so returns are allowed.
    for (const s of ['CONFIRMED', 'SHIPPED', 'DELIVERED']) {
      const r = await call(app, {
        method: 'PATCH',
        url: `/api/v1/orders/${orderId}/status`,
        headers: aliceHeaders(),
        payload: { status: s },
      })
      expect(r.statusCode).toBe(200)
    }
    // Pull the orderItemId via Prisma to keep this test independent
    // of the orders detail shape.
    const item = await prismaUnsafe.orderItem.findFirstOrThrow({
      where: { orderId },
    })
    const ret = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/returns`,
      headers: aliceHeaders(),
      payload: {
        orderItemId: item.id,
        reason: 'DEFECTIVE',
        quantityReturned: 1,
        refundAmount: 12000,
        returnShippingCost: 0,
      },
    })
    expect(ret.statusCode).toBe(201)

    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/orders?limit=20',
      headers: aliceHeaders(),
    })
    const row = (res.json().data as any[]).find((r) => r.id === orderId)
    expect(row.hasActiveReturn).toBe(true)
  })

  it('hasActiveExchange flips when an exchange is created', async () => {
    const { orderId } = await createOrder()
    for (const s of ['CONFIRMED', 'SHIPPED']) {
      const r = await call(app, {
        method: 'PATCH',
        url: `/api/v1/orders/${orderId}/status`,
        headers: aliceHeaders(),
        payload: { status: s },
      })
      expect(r.statusCode).toBe(200)
    }
    // Seed a second variant to swap into.
    const p2 = await prismaUnsafe.product.create({
      data: {
        userId: alice.userId,
        boutiqueId: alice.boutiqueId,
        name: 'Swap target',
        baseCostPrice: 4000,
        baseSellPrice: 9000,
        variants: {
          create: {
            boutiqueId: alice.boutiqueId,
            sku: `FLAGS-SWAP-${Date.now()}`,
            stockQuantity: 50,
            onHandQuantity: 50,
          },
        },
      },
      include: { variants: true },
    })
    const ex = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/exchanges`,
      headers: aliceHeaders(),
      payload: {
        newProductId: p2.id,
        newVariantId: p2.variants[0]!.id,
      },
    })
    expect(ex.statusCode).toBe(201)

    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/orders?limit=20',
      headers: aliceHeaders(),
    })
    const row = (res.json().data as any[]).find((r) => r.id === orderId)
    expect(row.hasActiveExchange).toBe(true)
  })

  it('multi-flag customer surfaces every signal together', async () => {
    const { orderId, customerId } = await createOrder()
    await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/profile`,
      headers: aliceHeaders(),
      payload: { tags: ['VIP'] },
    })
    await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/toggles`,
      headers: aliceHeaders(),
      payload: { isBlocked: true, blockReason: 'Test', codEnabled: false },
    })
    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/orders?limit=20',
      headers: aliceHeaders(),
    })
    const row = (res.json().data as any[]).find((r) => r.id === orderId)
    expect(row.customerTags).toEqual(['VIP'])
    expect(row.customerIsBlocked).toBe(true)
    expect(row.customerCodEnabled).toBe(false)
  })
})
