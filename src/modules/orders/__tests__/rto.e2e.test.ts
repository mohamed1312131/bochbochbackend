/**
 * E2E tests for /api/v1/orders/:id/rto — RTO Tracking (NEW_FEATURES_SPEC §1.3).
 *
 * Covers:
 *   - SHIPPED → RTO_IN_TRANSIT: status only, stock unchanged
 *   - re-mark IN_TRANSIT (idempotent) updates the reason
 *   - RTO_IN_TRANSIT → RTO_RECEIVED: stock restored + COD bumped
 *   - 3rd RECEIVED on same customer → codEnabled auto-flipped false
 *   - PENDING → 400
 *   - cross-tenant → 404
 *   - SHIPPED → RECEIVED directly → 400 (must come from IN_TRANSIT)
 *   - re-attempt via PATCH /:id/status works (IN_TRANSIT → SHIPPED)
 *   - second RECEIVED on already-RECEIVED → 400
 *   - bundle items skipped from stock restore
 *   - Zod rejects bad reason / bad status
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
let aliceProduct2Id: string
let aliceVariant2Id: string
let aliceBundleId: string
let aliceBundleVariantId: string
let aliceComponentVariantId: string

beforeAll(async () => {
  app = await buildTestApp()
  const keys = await redis.keys('rl:*')
  if (keys.length) await redis.del(keys)

  alice = await seedAuthenticatedUser({ boutiqueName: 'Alice RTO Shop' })
  bob = await seedAuthenticatedUser({ boutiqueName: 'Bob RTO Shop' })

  const a1 = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'RTO item',
      baseCostPrice: 5000,
      baseSellPrice: 12000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `RTO-A1-${Date.now()}`,
          stockQuantity: 100,
          onHandQuantity: 100,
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
      name: 'RTO item 2',
      baseCostPrice: 4000,
      baseSellPrice: 9000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `RTO-A2-${Date.now()}`,
          stockQuantity: 50,
          onHandQuantity: 50,
        },
      },
    },
    include: { variants: true },
  })
  aliceProduct2Id = a2.id
  aliceVariant2Id = a2.variants[0]!.id

  const componentProduct = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'RTO bundle component',
      baseCostPrice: 2000,
      baseSellPrice: 5000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `RTO-COMP-${Date.now()}`,
          stockQuantity: 100,
          onHandQuantity: 100,
        },
      },
    },
    include: { variants: true },
  })
  aliceComponentVariantId = componentProduct.variants[0]!.id

  const bundle = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'RTO bundle',
      baseCostPrice: 3000,
      baseSellPrice: 7000,
      isBundle: true,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `RTO-AB-${Date.now()}`,
          stockQuantity: 0,
          onHandQuantity: 0,
        },
      },
    },
    include: { variants: true },
  })
  aliceBundleId = bundle.id
  aliceBundleVariantId = bundle.variants[0]!.id

  await prismaUnsafe.bundleComponent.create({
    data: {
      bundleId: bundle.id,
      componentId: aliceComponentVariantId,
      quantity: 1,
    },
  })
})

afterAll(async () => {
  await deleteTestUser(alice.userId)
  await deleteTestUser(bob.userId)
  await closeTestApp()
})

const aliceHeaders = () => ({ ...alice.authHeader, ...alice.boutiqueHeader })
const bobHeaders = () => ({ ...bob.authHeader, ...bob.boutiqueHeader })

function buildOrderPayload(opts: {
  phone?: string
  items?: Array<{
    productId: string
    variantId: string
    quantity?: number
    unitPrice?: number
  }>
}) {
  return {
    customer: {
      name: 'RTO buyer',
      phone:
        opts.phone ??
        `+216${Math.floor(20000000 + Math.random() * 80000000)}`,
    },
    items: (opts.items ?? [
      { productId: aliceProductId, variantId: aliceVariantId },
    ]).map((i) => ({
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

async function createShippedOrder(payload?: ReturnType<typeof buildOrderPayload>) {
  const finalPayload = payload ?? buildOrderPayload({})
  const res = await call(app, {
    method: 'POST',
    url: '/api/v1/orders',
    headers: aliceHeaders(),
    payload: finalPayload,
  })
  if (res.statusCode !== 201) {
    throw new Error(`order create failed: ${res.statusCode} ${res.body}`)
  }
  const orderId = res.json().id
  const customerId = res.json().customer.id
  await transitionTo(orderId, 'CONFIRMED')
  await transitionTo(orderId, 'SHIPPED')
  return { orderId, customerId }
}

describe('POST /:id/rto — auth + tenant + state machine', () => {
  let pendingOrderId: string

  it('seeds a PENDING order for negative tests', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/orders',
      headers: aliceHeaders(),
      payload: buildOrderPayload({}),
    })
    expect(res.statusCode).toBe(201)
    pendingOrderId = res.json().id
  })

  it('returns 401 without auth', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${pendingOrderId}/rto`,
      payload: { reason: 'REFUSED', status: 'RTO_IN_TRANSIT' },
    })
    expect(res.statusCode).toBe(401)
  })

  it('Bob cannot mark RTO on Alice\'s order — 404', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${pendingOrderId}/rto`,
      headers: bobHeaders(),
      payload: { reason: 'REFUSED', status: 'RTO_IN_TRANSIT' },
    })
    expect(res.statusCode).toBe(404)
  })

  it('rejects RTO on PENDING order — 400', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${pendingOrderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'REFUSED', status: 'RTO_IN_TRANSIT' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().message).toMatch(/expédiée/i)
  })

  it('rejects skipping IN_TRANSIT (SHIPPED → RECEIVED directly) — 400', async () => {
    const { orderId } = await createShippedOrder()
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'REFUSED', status: 'RTO_RECEIVED' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().message).toMatch(/transit/i)
  })

  it('Zod rejects bad reason — 400', async () => {
    const { orderId } = await createShippedOrder()
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'BANANA', status: 'RTO_IN_TRANSIT' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('Zod rejects bad status (e.g. SHIPPED) — 400', async () => {
    const { orderId } = await createShippedOrder()
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'REFUSED', status: 'SHIPPED' },
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('POST /:id/rto — RTO_IN_TRANSIT (status only)', () => {
  it('SHIPPED → RTO_IN_TRANSIT: flips status, stock unchanged, no movements', async () => {
    const { orderId } = await createShippedOrder()

    const variantBefore = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceVariantId },
    })
    const onHandBefore = variantBefore.onHandQuantity

    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'REFUSED', status: 'RTO_IN_TRANSIT' },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.order.status).toBe('RTO_IN_TRANSIT')
    expect(body.order.rtoReason).toBe('REFUSED')
    expect(body.order.rtoReceivedAt).toBeNull()
    expect(body.stockRestored).toEqual([])
    expect(body.customer).toBeNull()

    const variantAfter = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceVariantId },
    })
    expect(variantAfter.onHandQuantity).toBe(onHandBefore)

    const movements = await prismaUnsafe.stockMovement.findMany({
      where: {
        referenceType: 'ORDER',
        referenceId: orderId,
        type: 'RTO_RESTORE',
      },
    })
    expect(movements).toHaveLength(0)
  })

  it('idempotent re-mark IN_TRANSIT updates the reason', async () => {
    const { orderId } = await createShippedOrder()
    await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'REFUSED', status: 'RTO_IN_TRANSIT' },
    })

    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'UNREACHABLE', status: 'RTO_IN_TRANSIT' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().order.rtoReason).toBe('UNREACHABLE')

    const dbOrder = await prismaUnsafe.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { status: true, rtoReason: true },
    })
    expect(dbOrder.status).toBe('RTO_IN_TRANSIT')
    expect(dbOrder.rtoReason).toBe('UNREACHABLE')
  })
})

describe('POST /:id/rto — RTO_RECEIVED (full path)', () => {
  it('IN_TRANSIT → RECEIVED: stock restored + COD bumped + RTO_RESTORE movement', async () => {
    const { orderId, customerId } = await createShippedOrder(
      buildOrderPayload({
        items: [
          { productId: aliceProductId, variantId: aliceVariantId, quantity: 2 },
        ],
      }),
    )
    await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'REFUSED', status: 'RTO_IN_TRANSIT' },
    })

    const variantBefore = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceVariantId },
    })
    const customerBefore = await prismaUnsafe.customer.findUniqueOrThrow({
      where: { id: customerId },
    })

    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'UNREACHABLE', status: 'RTO_RECEIVED' },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.order.status).toBe('RTO_RECEIVED')
    expect(body.order.rtoReason).toBe('UNREACHABLE')
    expect(body.order.rtoReceivedAt).toBeTruthy()
    expect(body.stockRestored).toHaveLength(1)
    expect(body.stockRestored[0].variantId).toBe(aliceVariantId)
    expect(body.stockRestored[0].quantityRestored).toBe(2)
    expect(body.customer.id).toBe(customerId)
    expect(body.customer.codRefusalCount).toBe(
      customerBefore.codRefusalCount + 1,
    )
    expect(body.customer.codEnabled).toBe(true)
    expect(body.customer.autoDisabledNow).toBe(false)

    const variantAfter = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceVariantId },
    })
    expect(variantAfter.onHandQuantity).toBe(variantBefore.onHandQuantity + 2)

    const movements = await prismaUnsafe.stockMovement.findMany({
      where: {
        referenceType: 'ORDER',
        referenceId: orderId,
        type: 'RTO_RESTORE',
      },
    })
    expect(movements).toHaveLength(1)
    expect(movements[0]!.quantityChange).toBe(2)

    const customerAfter = await prismaUnsafe.customer.findUniqueOrThrow({
      where: { id: customerId },
    })
    expect(customerAfter.codRefusalCount).toBe(
      customerBefore.codRefusalCount + 1,
    )
  })

  it('rejects second RECEIVED on already-RECEIVED order — 400', async () => {
    const { orderId } = await createShippedOrder()
    await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'REFUSED', status: 'RTO_IN_TRANSIT' },
    })
    await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'REFUSED', status: 'RTO_RECEIVED' },
    })

    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'OTHER', status: 'RTO_RECEIVED' },
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('POST /:id/rto — COD auto-disable at threshold', () => {
  it('3rd RTO_RECEIVED on same customer auto-flips codEnabled to false', async () => {
    // Use a stable phone so all 3 orders bind to the same customer.
    const phone = `+216${Math.floor(20000000 + Math.random() * 80000000)}`

    let customerId = ''
    for (let i = 1; i <= 3; i++) {
      const { orderId, customerId: cid } = await createShippedOrder(
        buildOrderPayload({ phone }),
      )
      customerId = cid
      await call(app, {
        method: 'POST',
        url: `/api/v1/orders/${orderId}/rto`,
        headers: aliceHeaders(),
        payload: { reason: 'REFUSED', status: 'RTO_IN_TRANSIT' },
      })
      const res = await call(app, {
        method: 'POST',
        url: `/api/v1/orders/${orderId}/rto`,
        headers: aliceHeaders(),
        payload: { reason: 'REFUSED', status: 'RTO_RECEIVED' },
      })
      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(body.customer.codRefusalCount).toBe(i)
      if (i < 3) {
        expect(body.customer.codEnabled).toBe(true)
        expect(body.customer.autoDisabledNow).toBe(false)
      } else {
        expect(body.customer.codEnabled).toBe(false)
        expect(body.customer.autoDisabledNow).toBe(true)
      }
    }

    const customerAfter = await prismaUnsafe.customer.findUniqueOrThrow({
      where: { id: customerId },
    })
    expect(customerAfter.codRefusalCount).toBe(3)
    expect(customerAfter.codEnabled).toBe(false)
  })
})

describe('Re-attempt delivery via PATCH /:id/status', () => {
  it('RTO_IN_TRANSIT → SHIPPED works (re-attempt path)', async () => {
    const { orderId } = await createShippedOrder()
    await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'UNREACHABLE', status: 'RTO_IN_TRANSIT' },
    })

    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/orders/${orderId}/status`,
      headers: aliceHeaders(),
      payload: { status: 'SHIPPED' },
    })
    expect(res.statusCode).toBe(200)
    const dbOrder = await prismaUnsafe.order.findUniqueOrThrow({
      where: { id: orderId },
    })
    expect(dbOrder.status).toBe('SHIPPED')
    // rtoReason intentionally retained as historical context
    expect(dbOrder.rtoReason).toBe('UNREACHABLE')
  })
})

describe('POST /:id/rto — bundle items skipped', () => {
  it('does not restore bundle item stock; standard items still restored', async () => {
    const { orderId } = await createShippedOrder(
      buildOrderPayload({
        items: [
          { productId: aliceBundleId, variantId: aliceBundleVariantId },
          { productId: aliceProduct2Id, variantId: aliceVariant2Id, quantity: 2 },
        ],
      }),
    )
    await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'REFUSED', status: 'RTO_IN_TRANSIT' },
    })

    const compBefore = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceComponentVariantId },
    })

    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/rto`,
      headers: aliceHeaders(),
      payload: { reason: 'REFUSED', status: 'RTO_RECEIVED' },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()

    expect(body.stockRestored).toHaveLength(1)
    expect(body.stockRestored[0].variantId).toBe(aliceVariant2Id)

    // Bundle component on_hand untouched (bundle restore deferred to v1.x).
    const compAfter = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceComponentVariantId },
    })
    expect(compAfter.onHandQuantity).toBe(compBefore.onHandQuantity)
  })
})
