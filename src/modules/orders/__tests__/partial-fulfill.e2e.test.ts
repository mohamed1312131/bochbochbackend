/**
 * E2E tests for /api/v1/orders/:id/partial-fulfill — Partial Fulfillment
 * (NEW_FEATURES_SPEC §1.5).
 *
 * Covers:
 *   - SHIP_NOW splits items by isBackorder (SHIPPED + BACKORDERED) and
 *     flips order status to PARTIALLY_SHIPPED.
 *   - estimatedRestockDate is stamped on backordered items only.
 *   - WAIT returns the same split without writes.
 *   - Stock columns and stock_movements are untouched in both branches.
 *   - From PENDING → 400 (state machine).
 *   - Cross-tenant → 404.
 *   - Idempotent re-call from PARTIALLY_SHIPPED works.
 *   - Zod rejects unknown action / bad date format.
 *   - getById response shape includes fulfillmentStatus +
 *     estimatedRestockDate per item.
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

// In-stock variant.
let aliceInStockProductId: string
let aliceInStockVariantId: string
// Backorder-enabled, zero-stock variant.
let aliceBackorderProductId: string
let aliceBackorderVariantId: string
// Second in-stock variant for multi-item tests.
let aliceInStockProduct2Id: string
let aliceInStockVariant2Id: string

beforeAll(async () => {
  app = await buildTestApp()
  const keys = await redis.keys('rl:*')
  if (keys.length) await redis.del(keys)

  alice = await seedAuthenticatedUser({ boutiqueName: 'Alice PF Shop' })
  bob = await seedAuthenticatedUser({ boutiqueName: 'Bob PF Shop' })

  const inStock = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'PF in-stock item',
      baseCostPrice: 5000,
      baseSellPrice: 12000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `PF-S1-${Date.now()}`,
          stockQuantity: 100,
          onHandQuantity: 100,
        },
      },
    },
    include: { variants: true },
  })
  aliceInStockProductId = inStock.id
  aliceInStockVariantId = inStock.variants[0]!.id

  const inStock2 = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'PF in-stock item 2',
      baseCostPrice: 4000,
      baseSellPrice: 9000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `PF-S2-${Date.now()}`,
          stockQuantity: 50,
          onHandQuantity: 50,
        },
      },
    },
    include: { variants: true },
  })
  aliceInStockProduct2Id = inStock2.id
  aliceInStockVariant2Id = inStock2.variants[0]!.id

  // Backorder-enabled variant with zero stock — ordering it produces
  // an OrderItem with isBackorder=true.
  const backorder = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'PF backorder item',
      baseCostPrice: 6000,
      baseSellPrice: 14000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `PF-B1-${Date.now()}`,
          stockQuantity: 0,
          onHandQuantity: 0,
          backorderEnabled: true,
        },
      },
    },
    include: { variants: true },
  })
  aliceBackorderProductId = backorder.id
  aliceBackorderVariantId = backorder.variants[0]!.id
})

afterAll(async () => {
  await deleteTestUser(alice.userId)
  await deleteTestUser(bob.userId)
  await closeTestApp()
})

const aliceHeaders = () => ({ ...alice.authHeader, ...alice.boutiqueHeader })
const bobHeaders = () => ({ ...bob.authHeader, ...bob.boutiqueHeader })

interface ItemDescriptor {
  productId: string
  variantId: string
  quantity?: number
  unitPrice?: number
}

function buildOrderPayload(opts: {
  phone?: string
  items: ItemDescriptor[]
}) {
  return {
    customer: {
      name: 'PF buyer',
      phone:
        opts.phone ??
        `+216${Math.floor(20000000 + Math.random() * 80000000)}`,
    },
    items: opts.items.map((i) => ({
      productId: i.productId,
      variantId: i.variantId,
      quantity: i.quantity ?? 1,
      unitPrice: i.unitPrice ?? 12000,
    })),
    shippingCost: 0,
    discountAmount: 0,
    adSpend: 0,
  }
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

async function createMixedOrder(): Promise<{
  orderId: string
  customerId: string
}> {
  const payload = buildOrderPayload({
    items: [
      { productId: aliceInStockProductId, variantId: aliceInStockVariantId },
      { productId: aliceBackorderProductId, variantId: aliceBackorderVariantId },
    ],
  })
  const res = await call(app, {
    method: 'POST',
    url: '/api/v1/orders',
    headers: aliceHeaders(),
    payload,
  })
  if (res.statusCode !== 201) {
    throw new Error(`order create failed: ${res.statusCode} ${res.body}`)
  }
  const orderId = res.json().id
  const customerId = res.json().customer?.id ?? null
  await transitionTo(orderId, 'CONFIRMED')
  return { orderId, customerId }
}

async function createConfirmedAllInStockOrder(): Promise<{ orderId: string }> {
  const payload = buildOrderPayload({
    items: [
      { productId: aliceInStockProductId, variantId: aliceInStockVariantId },
      { productId: aliceInStockProduct2Id, variantId: aliceInStockVariant2Id },
    ],
  })
  const res = await call(app, {
    method: 'POST',
    url: '/api/v1/orders',
    headers: aliceHeaders(),
    payload,
  })
  if (res.statusCode !== 201) {
    throw new Error(`order create failed: ${res.statusCode} ${res.body}`)
  }
  const orderId = res.json().id
  await transitionTo(orderId, 'CONFIRMED')
  return { orderId }
}

describe('POST /:id/partial-fulfill — auth + tenant + state machine', () => {
  let pendingOrderId: string

  it('seeds a PENDING order for negative tests', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/orders',
      headers: aliceHeaders(),
      payload: buildOrderPayload({
        items: [
          { productId: aliceInStockProductId, variantId: aliceInStockVariantId },
        ],
      }),
    })
    expect(res.statusCode).toBe(201)
    pendingOrderId = res.json().id
  })

  it('returns 401 without auth', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${pendingOrderId}/partial-fulfill`,
      payload: { action: 'SHIP_NOW' },
    })
    expect(res.statusCode).toBe(401)
  })

  it("Bob cannot partial-fulfill Alice's order — 404", async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${pendingOrderId}/partial-fulfill`,
      headers: bobHeaders(),
      payload: { action: 'SHIP_NOW' },
    })
    expect(res.statusCode).toBe(404)
  })

  it('rejects partial-fulfill on PENDING order — 400', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${pendingOrderId}/partial-fulfill`,
      headers: aliceHeaders(),
      payload: { action: 'SHIP_NOW' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().message).toMatch(/confirmée|expédiée/i)
  })

  it('Zod rejects unknown action — 400', async () => {
    const { orderId } = await createConfirmedAllInStockOrder()
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/partial-fulfill`,
      headers: aliceHeaders(),
      payload: { action: 'BANANA' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('Zod rejects malformed estimatedRestockDate — 400', async () => {
    const { orderId } = await createConfirmedAllInStockOrder()
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/partial-fulfill`,
      headers: aliceHeaders(),
      payload: { action: 'SHIP_NOW', estimatedRestockDate: '11/05/2026' },
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('POST /:id/partial-fulfill — SHIP_NOW (mixed order)', () => {
  it('flips items by isBackorder + stamps restock + flips order to PARTIALLY_SHIPPED', async () => {
    const { orderId } = await createMixedOrder()

    const inStockVariantBefore = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceInStockVariantId },
    })
    const backorderVariantBefore = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceBackorderVariantId },
    })

    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/partial-fulfill`,
      headers: aliceHeaders(),
      payload: {
        action: 'SHIP_NOW',
        estimatedRestockDate: '2026-06-01',
      },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()

    expect(body.order.status).toBe('PARTIALLY_SHIPPED')
    expect(body.shippedItems).toHaveLength(1)
    expect(body.backorderedItems).toHaveLength(1)
    expect(body.shippedItems[0].variantId).toBe(aliceInStockVariantId)
    expect(body.shippedItems[0].fulfillmentStatus).toBe('SHIPPED')
    expect(body.shippedItems[0].estimatedRestockDate).toBeNull()
    expect(body.backorderedItems[0].variantId).toBe(aliceBackorderVariantId)
    expect(body.backorderedItems[0].fulfillmentStatus).toBe('BACKORDERED')
    expect(body.backorderedItems[0].estimatedRestockDate).toBeTruthy()
    expect(body.customer).not.toBeNull()
    expect(body.customer.preferredContactChannel).toBe('WHATSAPP')

    // DB-side: row statuses match.
    const items = await prismaUnsafe.orderItem.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
    })
    expect(items).toHaveLength(2)
    const inStockItem = items.find((i) => i.variantId === aliceInStockVariantId)!
    const backorderItem = items.find((i) => i.variantId === aliceBackorderVariantId)!
    expect(inStockItem.fulfillmentStatus).toBe('SHIPPED')
    expect(inStockItem.estimatedRestockDate).toBeNull()
    expect(backorderItem.fulfillmentStatus).toBe('BACKORDERED')
    expect(backorderItem.estimatedRestockDate).toBeTruthy()
    expect(backorderItem.estimatedRestockDate?.toISOString().slice(0, 10)).toBe(
      '2026-06-01',
    )

    // Stock columns untouched.
    const inStockVariantAfter = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceInStockVariantId },
    })
    expect(inStockVariantAfter.onHandQuantity).toBe(
      inStockVariantBefore.onHandQuantity,
    )
    expect(inStockVariantAfter.committedQuantity).toBe(
      inStockVariantBefore.committedQuantity,
    )
    const backorderVariantAfter = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceBackorderVariantId },
    })
    expect(backorderVariantAfter.onHandQuantity).toBe(
      backorderVariantBefore.onHandQuantity,
    )
    expect(backorderVariantAfter.backorderedQuantity).toBe(
      backorderVariantBefore.backorderedQuantity,
    )

    // No new stock_movements generated by partial-fulfill.
    const movements = await prismaUnsafe.stockMovement.findMany({
      where: { referenceType: 'ORDER', referenceId: orderId },
    })
    // The order creation seeded SALE movements for both lines — that's
    // baseline. partial-fulfill must not have added anything.
    const types = new Set(movements.map((m) => m.type))
    expect(types.has('SALE')).toBe(true)
    expect(types.has('ISSUE_RESTORE')).toBe(false)
    expect(types.has('RTO_RESTORE')).toBe(false)
    // Spot-check: count of SALE rows equals number of lines (2).
    expect(movements.filter((m) => m.type === 'SALE')).toHaveLength(2)
  })

  it('idempotent re-call from PARTIALLY_SHIPPED is safe', async () => {
    const { orderId } = await createMixedOrder()
    await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/partial-fulfill`,
      headers: aliceHeaders(),
      payload: { action: 'SHIP_NOW' },
    })

    // Second call — same outcome, same DB state.
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/partial-fulfill`,
      headers: aliceHeaders(),
      payload: { action: 'SHIP_NOW' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().order.status).toBe('PARTIALLY_SHIPPED')

    const items = await prismaUnsafe.orderItem.findMany({
      where: { orderId },
    })
    const shipped = items.filter((i) => i.fulfillmentStatus === 'SHIPPED')
    const backordered = items.filter((i) => i.fulfillmentStatus === 'BACKORDERED')
    expect(shipped).toHaveLength(1)
    expect(backordered).toHaveLength(1)
  })

  it('all-in-stock order: every line becomes SHIPPED, no backorder section', async () => {
    const { orderId } = await createConfirmedAllInStockOrder()
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/partial-fulfill`,
      headers: aliceHeaders(),
      payload: { action: 'SHIP_NOW' },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.shippedItems).toHaveLength(2)
    expect(body.backorderedItems).toHaveLength(0)
    expect(body.order.status).toBe('PARTIALLY_SHIPPED')
  })
})

describe('POST /:id/partial-fulfill — WAIT (preview only)', () => {
  it('returns split without writes; status stays CONFIRMED', async () => {
    const { orderId } = await createMixedOrder()

    const itemsBefore = await prismaUnsafe.orderItem.findMany({
      where: { orderId },
    })

    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/partial-fulfill`,
      headers: aliceHeaders(),
      payload: { action: 'WAIT' },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.shippedItems).toHaveLength(1)
    expect(body.backorderedItems).toHaveLength(1)
    expect(body.order.status).toBe('CONFIRMED')
    // Preview-only response should reflect PENDING fulfillment status
    // (since nothing was written yet).
    expect(body.shippedItems[0].fulfillmentStatus).toBe('PENDING')
    expect(body.backorderedItems[0].fulfillmentStatus).toBe('PENDING')

    // DB: no changes.
    const order = await prismaUnsafe.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { status: true },
    })
    expect(order.status).toBe('CONFIRMED')

    const itemsAfter = await prismaUnsafe.orderItem.findMany({
      where: { orderId },
    })
    for (const after of itemsAfter) {
      const before = itemsBefore.find((b) => b.id === after.id)!
      expect(after.fulfillmentStatus).toBe(before.fulfillmentStatus)
      expect(after.estimatedRestockDate).toEqual(before.estimatedRestockDate)
    }
  })
})

describe('GET /orders/:id response includes new fields', () => {
  it('exposes fulfillmentStatus + estimatedRestockDate on each item after SHIP_NOW', async () => {
    const { orderId } = await createMixedOrder()
    await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/partial-fulfill`,
      headers: aliceHeaders(),
      payload: {
        action: 'SHIP_NOW',
        estimatedRestockDate: '2026-07-15',
      },
    })

    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/orders/${orderId}`,
      headers: aliceHeaders(),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.status).toBe('PARTIALLY_SHIPPED')
    expect(body.items).toHaveLength(2)
    for (const it of body.items) {
      expect(['SHIPPED', 'BACKORDERED']).toContain(it.fulfillmentStatus)
    }
    const backorderItem = body.items.find(
      (i: any) => i.variantId === aliceBackorderVariantId,
    )
    expect(backorderItem.estimatedRestockDate).toBeTruthy()
    expect(backorderItem.estimatedRestockDate.slice(0, 10)).toBe('2026-07-15')
  })
})
