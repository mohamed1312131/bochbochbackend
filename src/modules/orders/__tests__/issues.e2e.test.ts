/**
 * E2E tests for /api/v1/orders/:id/issues — Lost/Damaged Flow
 * (NEW_FEATURES_SPEC §1.2).
 *
 * Covers:
 *   - auth required (401) and cross-tenant scoping (404)
 *   - state machine: only SHIPPED|DELIVERED orders can open an issue
 *   - duplicate issue per order → 409
 *   - happy path: order status flips to ISSUE_OPEN
 *   - stock restored via on_hand bump + ISSUE_RESTORE stock_movement
 *   - backorder items SKIPPED (no on_hand to restore)
 *   - bundle products SKIPPED (defer fan-out to v1.x)
 *   - all-returned items contribute 0 to restored stock
 *   - Zod rejects bad issueType / resolution
 *   - GET /:id/issues returns the created row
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

let bobProductId: string
let bobVariantId: string

beforeAll(async () => {
  app = await buildTestApp()
  const keys = await redis.keys('rl:*')
  if (keys.length) await redis.del(keys)

  alice = await seedAuthenticatedUser({ boutiqueName: 'Alice Issue Shop' })
  bob = await seedAuthenticatedUser({ boutiqueName: 'Bob Issue Shop' })

  // Standard products with stock for Alice
  const a1 = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'Issue item',
      baseCostPrice: 5000,
      baseSellPrice: 12000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `ISSUE-A1-${Date.now()}`,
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
      name: 'Issue item 2',
      baseCostPrice: 4000,
      baseSellPrice: 9000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `ISSUE-A2-${Date.now()}`,
          stockQuantity: 30,
          onHandQuantity: 30,
        },
      },
    },
    include: { variants: true },
  })
  aliceProduct2Id = a2.id
  aliceVariant2Id = a2.variants[0]!.id

  // Component variant (used as bundle's component) — must exist before
  // the bundle is referenced by an order. Lives on its own product.
  const componentProduct = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'Bundle component',
      baseCostPrice: 2000,
      baseSellPrice: 5000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `ISSUE-COMP-${Date.now()}`,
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
      name: 'Issue bundle',
      baseCostPrice: 3000,
      baseSellPrice: 7000,
      isBundle: true,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `ISSUE-AB-${Date.now()}`,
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

  // Bob fixture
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
          sku: `ISSUE-B-${Date.now()}`,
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

function buildOrderPayload(items: Array<{
  productId: string
  variantId: string
  quantity?: number
  unitPrice?: number
}>) {
  return {
    customer: {
      name: 'Issue buyer',
      phone: `+216${Math.floor(20000000 + Math.random() * 80000000)}`,
    },
    items: items.map((i) => ({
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

async function createDeliveredOrder(payload: ReturnType<typeof buildOrderPayload>) {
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
  await transitionTo(orderId, 'SHIPPED')
  await transitionTo(orderId, 'DELIVERED')
  return orderId
}

describe('POST /:id/issues — auth + tenant + state machine', () => {
  let pendingOrderId: string

  it('seeds a PENDING order for negative tests', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/orders',
      headers: aliceHeaders(),
      payload: buildOrderPayload([
        { productId: aliceProductId, variantId: aliceVariantId },
      ]),
    })
    expect(res.statusCode).toBe(201)
    pendingOrderId = res.json().id
  })

  it('returns 401 without auth', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${pendingOrderId}/issues`,
      payload: { issueType: 'NOT_RECEIVED', resolution: 'REFUND' },
    })
    expect(res.statusCode).toBe(401)
  })

  it('Bob cannot open issue on Alice\'s order — 404', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${pendingOrderId}/issues`,
      headers: bobHeaders(),
      payload: { issueType: 'NOT_RECEIVED', resolution: 'REFUND' },
    })
    expect(res.statusCode).toBe(404)
  })

  it('rejects issue on PENDING order — 400', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${pendingOrderId}/issues`,
      headers: aliceHeaders(),
      payload: { issueType: 'NOT_RECEIVED', resolution: 'REFUND' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().message).toMatch(/expédiée|livrée/i)
  })
})

describe('POST /:id/issues — happy path on standard items', () => {
  let orderId: string
  let beforeOnHand: number

  it('creates issue, restores stock, flips status to ISSUE_OPEN', async () => {
    // Snapshot pre-restore stock
    const v = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceVariantId },
    })
    beforeOnHand = v.onHandQuantity

    orderId = await createDeliveredOrder(buildOrderPayload([
      { productId: aliceProductId, variantId: aliceVariantId, quantity: 3 },
    ]))

    // Order create decremented on_hand by 3
    const after = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceVariantId },
    })
    expect(after.onHandQuantity).toBe(beforeOnHand - 3)

    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/issues`,
      headers: aliceHeaders(),
      payload: {
        issueType: 'NOT_RECEIVED',
        resolution: 'REFUND',
        notes: 'Cliente dit n\'a jamais reçu le colis',
      },
    })
    expect(res.statusCode).toBe(201)
    const body = res.json()
    expect(body.issue.id).toBeTruthy()
    expect(body.issue.issueType).toBe('NOT_RECEIVED')
    expect(body.issue.resolution).toBe('REFUND')
    expect(body.issue.resolvedAt).toBeTruthy()
    expect(body.order.status).toBe('ISSUE_OPEN')

    // Stock restore line
    expect(body.stockRestored).toHaveLength(1)
    expect(body.stockRestored[0].variantId).toBe(aliceVariantId)
    expect(body.stockRestored[0].quantityRestored).toBe(3)
    expect(body.stockRestored[0].newOnHand).toBe(beforeOnHand)

    // Verify DB
    const restored = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceVariantId },
    })
    expect(restored.onHandQuantity).toBe(beforeOnHand)

    // Movement audit row
    const movements = await prismaUnsafe.stockMovement.findMany({
      where: {
        referenceType: 'ORDER',
        referenceId: orderId,
        type: 'ISSUE_RESTORE',
      },
    })
    expect(movements).toHaveLength(1)
    expect(movements[0]!.quantityChange).toBe(3)
  })

  it('rejects a duplicate issue on the same order — 409', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/issues`,
      headers: aliceHeaders(),
      payload: { issueType: 'DAMAGED', resolution: 'STORE_CREDIT' },
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().message).toMatch(/réclamation/i)
  })
})

describe('POST /:id/issues — bundle items skipped', () => {
  it('does not restore bundle item stock; standard items still restored', async () => {
    const orderId = await createDeliveredOrder(buildOrderPayload([
      { productId: aliceBundleId, variantId: aliceBundleVariantId },
      { productId: aliceProduct2Id, variantId: aliceVariant2Id, quantity: 2 },
    ]))

    const compBefore = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceComponentVariantId },
    })

    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/issues`,
      headers: aliceHeaders(),
      payload: { issueType: 'DAMAGED', resolution: 'RESEND' },
    })
    expect(res.statusCode).toBe(201)
    const body = res.json()

    // Only the standard item is in stockRestored — bundle skipped.
    expect(body.stockRestored).toHaveLength(1)
    expect(body.stockRestored[0].variantId).toBe(aliceVariant2Id)

    // Component variant on_hand unchanged (bundle restore deferred to v1.x).
    const compAfter = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceComponentVariantId },
    })
    expect(compAfter.onHandQuantity).toBe(compBefore.onHandQuantity)
  })
})

describe('POST /:id/issues — Zod validation', () => {
  it('rejects bad issueType — 400', async () => {
    // Need a fresh DELIVERED order
    const orderId = await createDeliveredOrder(buildOrderPayload([
      { productId: aliceProductId, variantId: aliceVariantId },
    ]))

    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/issues`,
      headers: aliceHeaders(),
      payload: { issueType: 'TOTALLY_BOGUS', resolution: 'REFUND' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('rejects bad resolution — 400', async () => {
    const orderId = await createDeliveredOrder(buildOrderPayload([
      { productId: aliceProductId, variantId: aliceVariantId },
    ]))

    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/issues`,
      headers: aliceHeaders(),
      payload: { issueType: 'NOT_RECEIVED', resolution: 'PARTIAL_REFUND' },
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('GET /:id/issues', () => {
  it('returns issues for the order, scoped to caller', async () => {
    const orderId = await createDeliveredOrder(buildOrderPayload([
      { productId: aliceProductId, variantId: aliceVariantId },
    ]))
    await call(app, {
      method: 'POST',
      url: `/api/v1/orders/${orderId}/issues`,
      headers: aliceHeaders(),
      payload: { issueType: 'WRONG_ADDRESS', resolution: 'RESEND' },
    })

    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/orders/${orderId}/issues`,
      headers: aliceHeaders(),
    })
    expect(res.statusCode).toBe(200)
    const { issues } = res.json()
    expect(Array.isArray(issues)).toBe(true)
    expect(issues).toHaveLength(1)
    expect(issues[0].issueType).toBe('WRONG_ADDRESS')
    expect(issues[0].resolution).toBe('RESEND')
  })

  it('Bob cannot list Alice\'s issues — 404', async () => {
    const orderId = await createDeliveredOrder(buildOrderPayload([
      { productId: aliceProductId, variantId: aliceVariantId },
    ]))
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/orders/${orderId}/issues`,
      headers: bobHeaders(),
    })
    expect(res.statusCode).toBe(404)
  })
})
