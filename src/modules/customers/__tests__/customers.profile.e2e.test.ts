/**
 * E2E tests for Feature 5 — Customer profile API surface.
 *
 * Covers:
 *   - GET /customers/:id exposes all new fields with safe defaults
 *   - PATCH /customers/:id/profile: birthday set + clear, channel,
 *     tags REPLACE semantics
 *   - PATCH /customers/:id/risk: level + reason + riskUpdatedAt
 *     stamping (idempotent same-value doesn't re-stamp)
 *   - PATCH /customers/:id/toggles now accepts codEnabled
 *   - cross-tenant 404 on both new endpoints
 *   - empty body → 400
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
let bob: Awaited<ReturnType<typeof seedAuthenticatedUser>>

let aliceProductId: string
let aliceVariantId: string

beforeAll(async () => {
  app = await buildTestApp()
  const keys = await redis.keys('rl:*')
  if (keys.length) await redis.del(keys)

  alice = await seedAuthenticatedUser({ boutiqueName: 'Alice Profile Shop' })
  bob = await seedAuthenticatedUser({ boutiqueName: 'Bob Profile Shop' })

  const a1 = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'Profile-test item',
      baseCostPrice: 5000,
      baseSellPrice: 12000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `PROFILE-${Date.now()}`,
          stockQuantity: 50,
          onHandQuantity: 50,
        },
      },
    },
    include: { variants: true },
  })
  aliceProductId = a1.id
  aliceVariantId = a1.variants[0]!.id
})

afterAll(async () => {
  await deleteTestUser(alice.userId)
  await deleteTestUser(bob.userId)
  await closeTestApp()
})

const aliceHeaders = () => ({ ...alice.authHeader, ...alice.boutiqueHeader })
const bobHeaders = () => ({ ...bob.authHeader, ...bob.boutiqueHeader })

const customerPhone = `+216${Math.floor(20000000 + Math.random() * 80000000)}`
let customerId: string

async function postOrder() {
  return call(app, {
    method: 'POST',
    url: '/api/v1/orders',
    headers: aliceHeaders(),
    payload: {
      customer: { name: 'Profile buyer', phone: customerPhone },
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
}

describe('fixture — seed customer', () => {
  it('creates a customer via order POST', async () => {
    const res = await postOrder()
    expect(res.statusCode).toBe(201)
    customerId = res.json().customer.id
  })
})

describe('GET /customers/:id — new profile fields surface with defaults', () => {
  it('exposes the 9 new fields with their schema defaults', async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}`,
      headers: aliceHeaders(),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.birthday).toBeNull()
    expect(body.preferredContactChannel).toBe('WHATSAPP')
    expect(body.codEnabled).toBe(true)
    expect(body.codRefusalCount).toBe(0)
    expect(body.riskLevel).toBe('GREEN')
    expect(body.riskReason).toBeNull()
    expect(body.riskUpdatedAt).toBeNull()
    expect(body.rfmSegment).toBe('NEW')
    expect(body.rfmUpdatedAt).toBeNull()
  })

  // F10 — COD success bar feed
  it('exposes stats.codAccepted + stats.codTotal', async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}`,
      headers: aliceHeaders(),
    })
    expect(res.statusCode).toBe(200)
    const stats = res.json().stats
    // The seed order is PENDING (never transitioned), so codTotal=1
    // (counted), codAccepted=0 (not delivered).
    expect(stats.codTotal).toBe(1)
    expect(stats.codAccepted).toBe(0)
  })

  it('codAccepted increments when an order reaches DELIVERED', async () => {
    // Move the seed order through CONFIRMED → SHIPPED → DELIVERED.
    const orderListRes = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}/orders`,
      headers: aliceHeaders(),
    })
    const orderId = orderListRes.json().data[0].id as string
    for (const status of ['CONFIRMED', 'SHIPPED', 'DELIVERED']) {
      const r = await call(app, {
        method: 'PATCH',
        url: `/api/v1/orders/${orderId}/status`,
        headers: aliceHeaders(),
        payload: { status },
      })
      expect(r.statusCode).toBe(200)
    }

    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}`,
      headers: aliceHeaders(),
    })
    const stats = res.json().stats
    expect(stats.codTotal).toBe(1)
    expect(stats.codAccepted).toBe(1)
  })
})

describe('PATCH /customers/:id/profile', () => {
  it('sets birthday + channel + tags', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/profile`,
      headers: aliceHeaders(),
      payload: {
        birthday: '1992-06-15',
        preferredContactChannel: 'INSTAGRAM_DM',
        tags: ['VIP', 'Fidèle'],
      },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.birthday).toMatch(/^1992-06-15/)
    expect(body.preferredContactChannel).toBe('INSTAGRAM_DM')
    expect(body.tags).toEqual(['VIP', 'Fidèle'])
  })

  it('clears birthday with explicit null', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/profile`,
      headers: aliceHeaders(),
      payload: { birthday: null },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().birthday).toBeNull()
  })

  it('tags is REPLACE semantics — sending [] clears all', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/profile`,
      headers: aliceHeaders(),
      payload: { tags: [] },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().tags).toEqual([])
  })

  it('rejects bad channel — 400', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/profile`,
      headers: aliceHeaders(),
      payload: { preferredContactChannel: 'TELEPATHY' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('rejects malformed birthday — 400', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/profile`,
      headers: aliceHeaders(),
      payload: { birthday: '15/06/1992' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('empty body → 400', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/profile`,
      headers: aliceHeaders(),
      payload: {},
    })
    expect(res.statusCode).toBe(400)
  })

  it('Bob cannot edit Alice\'s customer — 404', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/profile`,
      headers: bobHeaders(),
      payload: { preferredContactChannel: 'SMS' },
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('PATCH /customers/:id/risk', () => {
  it('YELLOW + reason → stamps riskUpdatedAt', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/risk`,
      headers: aliceHeaders(),
      payload: { riskLevel: 'YELLOW', riskReason: '2 retours sur 5 commandes' },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.riskLevel).toBe('YELLOW')
    expect(body.riskReason).toBe('2 retours sur 5 commandes')
    expect(body.riskUpdatedAt).toBeTruthy()
  })

  it('same level + same reason → does NOT re-stamp riskUpdatedAt', async () => {
    const before = await prismaUnsafe.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: { riskUpdatedAt: true },
    })
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/risk`,
      headers: aliceHeaders(),
      payload: { riskLevel: 'YELLOW', riskReason: '2 retours sur 5 commandes' },
    })
    expect(res.statusCode).toBe(200)
    const after = await prismaUnsafe.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: { riskUpdatedAt: true },
    })
    expect(after.riskUpdatedAt!.getTime()).toBe(before.riskUpdatedAt!.getTime())
  })

  it('level change → re-stamps riskUpdatedAt', async () => {
    const before = await prismaUnsafe.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: { riskUpdatedAt: true },
    })
    // Give the clock a beat so the new timestamp is strictly later.
    await new Promise((r) => setTimeout(r, 10))
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/risk`,
      headers: aliceHeaders(),
      payload: { riskLevel: 'RED' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().riskLevel).toBe('RED')
    const after = await prismaUnsafe.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: { riskUpdatedAt: true },
    })
    expect(after.riskUpdatedAt!.getTime()).toBeGreaterThan(
      before.riskUpdatedAt!.getTime(),
    )
  })

  it('rejects bad level — 400', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/risk`,
      headers: aliceHeaders(),
      payload: { riskLevel: 'PURPLE' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('Bob cannot edit Alice\'s customer risk — 404', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/risk`,
      headers: bobHeaders(),
      payload: { riskLevel: 'GREEN' },
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('PATCH /customers/:id/toggles — codEnabled (added in F5)', () => {
  it('flips codEnabled without touching other toggle fields', async () => {
    const before = await prismaUnsafe.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: {
        isBlocked: true,
        requirePrepayment: true,
        codEnabled: true,
      },
    })
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/toggles`,
      headers: aliceHeaders(),
      payload: { codEnabled: !before.codEnabled },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.codEnabled).toBe(!before.codEnabled)
    // Untouched
    expect(body.isBlocked).toBe(before.isBlocked)
    expect(body.requirePrepayment).toBe(before.requirePrepayment)
  })
})
