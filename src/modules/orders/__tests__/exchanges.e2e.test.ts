/**
 * E2E tests for /api/v1/orders/:id/exchanges via app.inject.
 *
 * Covers:
 *   - auth required (401) and tenant scoping (404 cross-tenant)
 *   - state machine: only SHIPPED|DELIVERED|EXCHANGE_IN_PROGRESS may exchange
 *   - IDOR: newVariantId/newProductId must belong to caller's boutique
 *   - IDOR: originalVariantId must be in this specific order
 *   - status flip to EXCHANGE_IN_PROGRESS + multiple exchanges per order
 *   - bundle products cannot be exchange targets (v1 limitation)
 *   - stockWarning when target variant has zero on_hand
 *   - all cost fields optional (null-through behavior)
 *   - GET /:id/exchanges returns created rows scoped by tenant
 *   - Zod validation (cost bounds)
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

// Alice fixtures
let aliceProductId: string
let aliceVariantId: string         // initial sold variant
let aliceProduct2Id: string
let aliceVariant2Id: string        // valid swap target with stock
let aliceProduct3Id: string
let aliceVariant3Id: string        // out-of-stock target → stockWarning
let aliceBundleId: string
let aliceBundleVariantId: string   // bundle target — should be rejected
let alicePendingOrderId: string    // PENDING — cannot exchange
let aliceDeliveredOrderId: string  // DELIVERED — can exchange

// Bob fixtures (cross-tenant)
let bobProductId: string
let bobVariantId: string

beforeAll(async () => {
  app = await buildTestApp()
  // Reset any rate-limit counters left over from sibling suites in the
  // same singleFork run.
  const keys = await redis.keys('rl:*')
  if (keys.length) await redis.del(keys)

  alice = await seedAuthenticatedUser({ boutiqueName: 'Alice Exchange Shop' })
  bob = await seedAuthenticatedUser({ boutiqueName: 'Bob Exchange Shop' })

  // Alice: original product (sold) + two swap targets + a bundle
  const a1 = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'Alice item 1',
      baseCostPrice: 5000,
      baseSellPrice: 10000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `EXCH-A1-${Date.now()}`,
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
      name: 'Alice item 2',
      baseCostPrice: 4000,
      baseSellPrice: 9000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `EXCH-A2-${Date.now()}`,
          stockQuantity: 20,
          onHandQuantity: 20,
        },
      },
    },
    include: { variants: true },
  })
  aliceProduct2Id = a2.id
  aliceVariant2Id = a2.variants[0]!.id

  const a3 = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'Alice OOS item',
      baseCostPrice: 3000,
      baseSellPrice: 7500,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `EXCH-A3-${Date.now()}`,
          stockQuantity: 0,
          onHandQuantity: 0,
        },
      },
    },
    include: { variants: true },
  })
  aliceProduct3Id = a3.id
  aliceVariant3Id = a3.variants[0]!.id

  const aBundle = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'Alice bundle',
      baseCostPrice: 8000,
      baseSellPrice: 15000,
      isBundle: true,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `EXCH-AB-${Date.now()}`,
          stockQuantity: 0,
          onHandQuantity: 0,
        },
      },
    },
    include: { variants: true },
  })
  aliceBundleId = aBundle.id
  aliceBundleVariantId = aBundle.variants[0]!.id

  // Bob: one product+variant for cross-tenant IDOR test
  const b1 = await prismaUnsafe.product.create({
    data: {
      userId: bob.userId,
      boutiqueId: bob.boutiqueId,
      name: 'Bob item',
      baseCostPrice: 5000,
      baseSellPrice: 10000,
      variants: {
        create: {
          boutiqueId: bob.boutiqueId,
          sku: `EXCH-B-${Date.now()}`,
          stockQuantity: 50,
          onHandQuantity: 50,
        },
      },
    },
    include: { variants: true },
  })
  bobProductId = b1.id
  bobVariantId = b1.variants[0]!.id
})

afterAll(async () => {
  await deleteTestUser(alice.userId)
  await deleteTestUser(bob.userId)
  await closeTestApp()
})

const aliceHeaders = () => ({ ...alice.authHeader, ...alice.boutiqueHeader })
const bobHeaders = () => ({ ...bob.authHeader, ...bob.boutiqueHeader })

function buildOrderPayload(variantId = aliceVariantId, productId = aliceProductId, qty = 1) {
  return {
    customer: {
      name: 'Buyer',
      phone: `+216${Math.floor(20000000 + Math.random() * 80000000)}`,
    },
    items: [{ productId, variantId, quantity: qty, unitPrice: 12000 }],
    shippingCost: 0,
    discountAmount: 0,
    adSpend: 0,
  }
}

async function transitionTo(orderId: string, status: 'CONFIRMED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED') {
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

describe('exchanges — fixture orders', () => {
  it('seeds a PENDING and a DELIVERED order on Alice', async () => {
    // PENDING — created and left alone
    const pending = await call(app, {
      method: 'POST',
      url: '/api/v1/orders',
      headers: aliceHeaders(),
      payload: buildOrderPayload(),
    })
    expect(pending.statusCode).toBe(201)
    alicePendingOrderId = pending.json().id

    // DELIVERED — full lifecycle
    const created = await call(app, {
      method: 'POST',
      url: '/api/v1/orders',
      headers: aliceHeaders(),
      payload: buildOrderPayload(aliceVariantId, aliceProductId, 2),
    })
    expect(created.statusCode).toBe(201)
    aliceDeliveredOrderId = created.json().id

    await transitionTo(aliceDeliveredOrderId, 'CONFIRMED')
    await transitionTo(aliceDeliveredOrderId, 'SHIPPED')
    await transitionTo(aliceDeliveredOrderId, 'DELIVERED')

    const fresh = await prismaUnsafe.order.findUniqueOrThrow({
      where: { id: aliceDeliveredOrderId },
      select: { status: true },
    })
    expect(fresh.status).toBe('DELIVERED')
  })
})

describe('POST /:id/exchanges — auth + tenant gates', () => {
  it('returns 401 without auth header', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${aliceDeliveredOrderId}/exchanges`,
      payload: {
        newProductId: aliceProduct2Id,
        newVariantId: aliceVariant2Id,
      },
    })
    expect(res.statusCode).toBe(401)
  })

  it('Bob cannot exchange on Alice\'s order (cross-tenant) — 404', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${aliceDeliveredOrderId}/exchanges`,
      headers: bobHeaders(),
      payload: {
        newProductId: bobProductId,
        newVariantId: bobVariantId,
      },
    })
    expect(res.statusCode).toBe(404)
  })

  it('Alice cannot exchange to Bob\'s variant (cross-tenant target) — 404', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${aliceDeliveredOrderId}/exchanges`,
      headers: aliceHeaders(),
      payload: {
        newProductId: bobProductId,
        newVariantId: bobVariantId,
      },
    })
    expect(res.statusCode).toBe(404)
  })

  it('rejects mismatched variant/product (variant belongs to a different product) — 404', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${aliceDeliveredOrderId}/exchanges`,
      headers: aliceHeaders(),
      payload: {
        newProductId: aliceProduct2Id,
        newVariantId: aliceVariant3Id, // belongs to product 3, not 2
      },
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('POST /:id/exchanges — state machine', () => {
  it('rejects exchange on PENDING order — 400', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${alicePendingOrderId}/exchanges`,
      headers: aliceHeaders(),
      payload: {
        newProductId: aliceProduct2Id,
        newVariantId: aliceVariant2Id,
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().message).toMatch(/expédiée|livrée|impossible/i)
  })
})

describe('POST /:id/exchanges — happy path', () => {
  let firstExchangeId: string

  it('creates exchange on DELIVERED order, flips status, returns snapshot', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${aliceDeliveredOrderId}/exchanges`,
      headers: aliceHeaders(),
      payload: {
        originalVariantId: aliceVariantId,
        newProductId: aliceProduct2Id,
        newVariantId: aliceVariant2Id,
        returnShippingCost: 5000,
        redeliveryCost: 5000,
        priceDifference: -1000, // new item is cheaper
        notes: 'cliente a demandé taille 43',
      },
    })
    expect(res.statusCode).toBe(201)
    const body = res.json()
    expect(body.exchange.id).toBeTruthy()
    expect(body.exchange.newProductName).toBe('Alice item 2')
    expect(body.exchange.newUnitPrice).toBe(9000) // baseSellPrice fallback
    expect(body.exchange.returnShippingCost).toBe(5000)
    expect(body.exchange.priceDifference).toBe(-1000)
    expect(body.exchange.notes).toBe('cliente a demandé taille 43')
    expect(body.stockWarning).toBe(false)
    expect(body.order.status).toBe('EXCHANGE_IN_PROGRESS')
    firstExchangeId = body.exchange.id

    const dbOrder = await prismaUnsafe.order.findUniqueOrThrow({
      where: { id: aliceDeliveredOrderId },
      select: { status: true },
    })
    expect(dbOrder.status).toBe('EXCHANGE_IN_PROGRESS')
  })

  it('allows a second exchange on the same EXCHANGE_IN_PROGRESS order', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${aliceDeliveredOrderId}/exchanges`,
      headers: aliceHeaders(),
      payload: {
        newProductId: aliceProduct2Id,
        newVariantId: aliceVariant2Id,
      },
    })
    expect(res.statusCode).toBe(201)
    expect(res.json().exchange.id).not.toBe(firstExchangeId)
  })

  it('records null cost fields when omitted', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${aliceDeliveredOrderId}/exchanges`,
      headers: aliceHeaders(),
      payload: {
        newProductId: aliceProduct2Id,
        newVariantId: aliceVariant2Id,
      },
    })
    expect(res.statusCode).toBe(201)
    const ex = res.json().exchange
    expect(ex.returnShippingCost).toBeNull()
    expect(ex.redeliveryCost).toBeNull()
    expect(ex.priceDifference).toBeNull()
    expect(ex.notes).toBeNull()
  })

  it('returns stockWarning=true when target variant has zero on_hand', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${aliceDeliveredOrderId}/exchanges`,
      headers: aliceHeaders(),
      payload: {
        newProductId: aliceProduct3Id,
        newVariantId: aliceVariant3Id,
      },
    })
    expect(res.statusCode).toBe(201)
    expect(res.json().stockWarning).toBe(true)
  })
})

describe('POST /:id/exchanges — validation & business rules', () => {
  it('rejects exchange targeting a bundle product — 400', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${aliceDeliveredOrderId}/exchanges`,
      headers: aliceHeaders(),
      payload: {
        newProductId: aliceBundleId,
        newVariantId: aliceBundleVariantId,
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().message).toMatch(/pack/i)
  })

  it('rejects originalVariantId not belonging to this order — 400', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${aliceDeliveredOrderId}/exchanges`,
      headers: aliceHeaders(),
      payload: {
        originalVariantId: aliceVariant2Id, // Alice owns it but it's not in the order
        newProductId: aliceProduct2Id,
        newVariantId: aliceVariant2Id,
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().message).toMatch(/article original/i)
  })

  it('rejects returnShippingCost above 200_000 millimes — 400', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${aliceDeliveredOrderId}/exchanges`,
      headers: aliceHeaders(),
      payload: {
        newProductId: aliceProduct2Id,
        newVariantId: aliceVariant2Id,
        returnShippingCost: 200_001,
      },
    })
    expect(res.statusCode).toBe(400)
  })

  it('accepts negative priceDifference within bounds', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${aliceDeliveredOrderId}/exchanges`,
      headers: aliceHeaders(),
      payload: {
        newProductId: aliceProduct2Id,
        newVariantId: aliceVariant2Id,
        priceDifference: -50_000,
      },
    })
    expect(res.statusCode).toBe(201)
    expect(res.json().exchange.priceDifference).toBe(-50_000)
  })
})

describe('GET /:id/exchanges', () => {
  it('returns exchanges for the order, scoped to caller', async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/orders/${aliceDeliveredOrderId}/exchanges`,
      headers: aliceHeaders(),
    })
    expect(res.statusCode).toBe(200)
    const { exchanges } = res.json()
    expect(Array.isArray(exchanges)).toBe(true)
    expect(exchanges.length).toBeGreaterThanOrEqual(2)
    // Newest first
    const sorted = [...exchanges].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )
    expect(exchanges).toEqual(sorted)
  })

  it('Bob cannot list Alice\'s exchanges — 404', async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/orders/${aliceDeliveredOrderId}/exchanges`,
      headers: bobHeaders(),
    })
    expect(res.statusCode).toBe(404)
  })
})
